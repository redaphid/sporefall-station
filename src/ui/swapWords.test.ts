// @vitest-environment happy-dom
//
// Five finds, four places. "Stowed: swap it in," says the gun, and Bram looks at it from
// both sides. Nobody ever told him that it opens.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEventLog } from '../app/eventLog'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { weaponStack } from '../game/systems/inventory'
import { STOWED_VERDICT } from '../game/systems/modEffect'
import { packModSwap } from '../game/systems/modSequence'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { addEntity } from '../game/world'
import { createModSwapQueue, createSwapQueues } from '../input/modSwapQueue'
import { createHud } from './hud'
import { createPlates } from './plates'
import { createScreens } from './screens'
import { buildSequence } from './sequenceModel'
import { createSequenceStrip } from './sequenceStrip'
import { HOW, stowedWords, swapDone, swapsAre, type SwapWay } from './swapWords'

const KNOWN = STOWED_VERDICT.reason
let mount: HTMLElement
beforeEach(() => {
  localStorage.clear()
  document.body.innerHTML = ''
  mount = document.createElement('div')
  document.body.appendChild(mount)
})
afterEach(() => {
  vi.unstubAllGlobals()
  swapsAre(() => undefined)
})

/** Two on one sofa, both with a gun that is full. */
const evening = () => {
  const w = worldFromRows(walledRoom(30, 12), { floor: 3, hostile: false })
  const people = [0, 1].map((slot) => spawnPlayer(w, slot, 6.5 + slot * 10, 5.5))
  for (const e of people) weaponStack(e)!.mods = ['heavy', 'rapid', 'velocity', 'pierce'].map((id) => ({ id, stacks: 1 }))
  const queues = createSwapQueues(createModSwapQueue(swapDone), 0, swapDone)
  const hud = createHud(mount, (a, b) => queues.own.push(a, b))
  const screens = createScreens(mount)
  const plates = createPlates(mount)
  const log = createEventLog()
  const step = (): void => {
    runTicks(w, new Map(), 1)
    log.afterTick(w.tick, w.events)
    const view: RenderView = { entities: w.entities, events: w.events, eventLog: log.entries, tick: w.tick, runEpoch: 1, level: w.level, floor: w.floor, missionText: '', missionComplete: false, gameOver: false, self: people[0], sofa: [1] }
    hud.update(view)
    plates.update(view)
    screens.update(view)
  }
  const find = (who: Entity, itemId: string): string => {
    const e = makeEntity('pickup', `mod.${itemId}`, who.pos.x, who.pos.y, 0.3)
    e.pickup = { itemId, qty: 1 }
    addEntity(w, e)
    step()
    return who === people[0]
      ? mount.querySelector('[data-role="toast"]')!.textContent!.split(' — ')[1]
      : mount.querySelector('[data-role=plate][data-slot="1"]')!.children[2].textContent!
  }
  step()
  return { w, people, find, step, queues }
}

describe('a find that went into the drawer', () => {
  it.each(['pause', 'icons', 'menu'] as SwapWay[])('says how to get it out (%s), to everybody on the sofa, until one of them has done it', (way) => {
    swapsAre(() => way)
    const { people, find, step } = evening()
    expect(find(people[0], 'frost')).toBe(HOW[way])
    expect(find(people[1], 'shock')).toBe(HOW[way])
    expect(find(people[0], 'homing'), 'and again: it was not done').toBe(HOW[way])
    // Two taps on the icons under their life, as a finger does it.
    const icon = (n: number): HTMLElement => mount.querySelectorAll<HTMLElement>('[data-role=mod-sequence] button[data-i]')[n]
    icon(0).click()
    expect(stowedWords(), 'one tap is a finger that slipped').toBe(HOW[way])
    icon(4).click()
    step()
    expect(find(people[0], 'explosive')).toBe(KNOWN)
    expect(find(people[1], 'split')).toBe(KNOWN)
  })

  it('counts when anybody does it, with a controller of their own too', () => {
    swapsAre(() => 'pause')
    const { queues, people, find } = evening()
    queues.of(1).push(2, 2)
    expect(find(people[1], 'frost'), 'on its own place is nowhere').toBe(HOW.pause)
    queues.of(1).push(0, 4)
    expect(find(people[1], 'homing')).toBe(KNOWN)
  })

  it('is remembered by this device in the next run, and what they were told is short', () => {
    swapsAre(() => 'pause')
    swapDone()
    expect(stowedWords()).toBe(KNOWN)
    localStorage.clear()
    expect(stowedWords()).toBe(HOW.pause)
    for (const words of Object.values(HOW)) {
      expect(words.startsWith('stowed: ')).toBe(true)
      expect(words.length).toBeLessThanOrEqual(30)
    }
  })

  it('and on the pause card the row of icons says it, until it is done or there is nothing to swap', () => {
    const { people } = evening()
    const strip = createSequenceStrip(swapDone)
    const row = (ids: string[]): string => {
      weaponStack(people[0])!.mods = ids.map((id) => ({ id, stacks: 1 }))
      strip.update(buildSequence(people[0], 1))
      return strip.el.textContent!
    }
    const tap = (n: number): void => strip.el.querySelectorAll<HTMLElement>('button')[n].click()
    expect(row(['heavy'])).toContain('next: ')
    expect(row(['heavy', 'frost'])).toContain('tap two to swap them')
    tap(0)
    expect(strip.el.textContent).toContain('tap another to swap')
    tap(0) // no, not that one
    expect(strip.el.textContent).toContain('tap two to swap them')
    tap(0)
    tap(1)
    expect(strip.el.textContent).toContain('next: ')
    expect(row(['frost', 'heavy', 'rapid'])).toContain('next: ')
  })

  it('where there is no way to do it, nobody is sent looking for one', () => {
    const { people, find } = evening()
    expect(find(people[0], 'frost')).toBe(KNOWN)
  })

  it('a shelf that is locked: told every time, and nothing breaks', () => {
    swapsAre(() => 'pause')
    const no = (): never => { throw new DOMException('no', 'QuotaExceededError') }
    vi.stubGlobal('localStorage', { getItem: no, setItem: no })
    expect(() => swapDone()).not.toThrow()
    expect(stowedWords()).toBe(HOW.pause)
  })

  it('a find that has another fault, or none, says that and not this', () => {
    swapsAre(() => 'pause')
    const { people, find, w } = evening()
    weaponStack(people[0])!.mods = [{ id: 'heavy', stacks: 1 }]
    expect(find(people[0], 'choke')).not.toContain('stowed')
    // And what was told is true: move it to the front, and it fires.
    weaponStack(people[0])!.mods = ['heavy', 'rapid', 'velocity', 'pierce', 'frost'].map((id) => ({ id, stacks: 1 }))
    runTicks(w, new Map([[0, { ...emptyInput(), modSwap: packModSwap(0, 4) }]]), 1)
    expect(weaponStack(people[0])!.mods!.map((m) => m.id)).toEqual(['frost', 'rapid', 'velocity', 'pierce', 'heavy'])
  })
})
