// @vitest-environment happy-dom
//
// Something hums on the floor of the pump room. Whoever steps on it first has it, and
// until now only one of them was ever told what it was.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createEventLog } from '../app/eventLog'
import type { RenderView } from '../app/session'
import { MODS } from '../game/data/mods'
import { makeEntity, type Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { weaponStack } from '../game/systems/inventory'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { addEntity, type World } from '../game/world'
import { playerColor } from '../render/playerIdentity'
import { ESSENCE_MS } from './essence'
import { createPlateReader, FOUND_TICKS } from './plateModel'
import { createPlates } from './plates'
import { createScreens } from './screens'

let mount: HTMLElement
beforeEach(() => {
  document.body.innerHTML = ''
  mount = document.createElement('div')
  document.body.appendChild(mount)
})

const lay = (w: World, modId: string, under: Entity): void => {
  const e = makeEntity('pickup', `mod.${modId}`, under.pos.x, under.pos.y, 0.3)
  e.pickup = { itemId: modId, qty: 1 }
  addEntity(w, e)
}
const called = (id: string): string => `${MODS[id].icon} ${MODS[id].name}`

/** `sofa`: who else plays on this screen. `logged`: with the page's event log, as in
 * the game, or with the newest tick's events alone. */
const evening = (sofa: number[] | undefined, logged = true) => {
  const w = worldFromRows(walledRoom(40, 12), { floor: 3, hostile: false })
  const people = [0, 1, 2, 3].map((slot) => spawnPlayer(w, slot, 4.5 + slot * 6, 5.5))
  const screens = createScreens(mount)
  const plates = createPlates(mount)
  const reader = createPlateReader()
  const log = createEventLog()
  const toast = mount.querySelector<HTMLElement>('[data-role="toast"]')!
  let runEpoch = 1
  const view = (): RenderView => ({ entities: w.entities, events: w.events, ...(logged && { eventLog: log.entries }), tick: w.tick, runEpoch, level: w.level, floor: w.floor, missionText: '', missionComplete: false, gameOver: false, self: people[0], ...(sofa && { sofa }) })
  /** So many ticks between one frame and the next. */
  const step = (ticks = 1): string => {
    toast.textContent = ''
    for (let t = 0; t < ticks; t++) {
      runTicks(w, new Map(), 1)
      log.afterTick(w.tick, w.events)
    }
    const v = view()
    plates.update(v)
    screens.update(v)
    // What sank here is a line of its own under this one (essence.test.ts).
    return (toast.firstChild?.textContent ?? '').replaceAll(/[\u00a0\u2003]/g, ' ')
  }
  step()
  /** The two lines on a plate where the gun and the scrip stand. */
  const plate = (slot: number): string[] => [...mount.querySelector(`[data-role=plate][data-slot="${slot}"]`)!.children].slice(1, 3).map((e) => e.textContent)
  const gunLine = (slot: number): HTMLElement => mount.querySelector<HTMLElement>(`[data-role=plate][data-slot="${slot}"]`)!.children[1] as HTMLElement
  const again = (): void => void runEpoch++
  return { w, people, step, plate, gunLine, view, reader, again }
}

describe.each([true, false])('a mod on the floor (event log: %s)', (logged) => {
  it('player two walks over it: their own plate says what it is and what it does, for as long as it takes to read, in their colour', () => {
    const { w, people, step, plate, gunLine } = evening([1], logged)
    const before = plate(1)
    lay(w, 'frost', people[1])
    expect(step(), 'and the middle of the screen says nothing').toBe('')
    expect(weaponStack(people[1])?.mods).toHaveLength(1)
    expect(plate(1)).toEqual([`Got ${called('frost')}`, 'freezes what it hits'])
    expect(gunLine(1).className).toBe('sf-found')
    expect(gunLine(1).parentElement!.style.getPropertyValue('--who')).toBe(playerColor(1))
    for (let t = 1; t < FOUND_TICKS; t++) {
      step()
      expect(plate(1)[0], `${t} ticks on`).toBe(`Got ${called('frost')}`)
    }
    step()
    expect([plate(1), gunLine(1).className]).toEqual([before, ''])
  })

  it('four of them, four mods, one tick: everybody reads their own', () => {
    const { w, people, step, plate } = evening([1, 2, 3], logged)
    const ids = ['pierce', 'homing', 'frost', 'lifesteal']
    ids.forEach((id, i) => lay(w, id, people[i]))
    expect(step()).toBe(`P1 · Got ${called('pierce')}: goes through enemies`)
    expect([1, 2, 3].map((slot) => plate(slot)[0])).toEqual(ids.slice(1).map((id) => `Got ${called(id)}`))
    expect([1, 2, 3].map((slot) => plate(slot)[1])).toEqual(['chases what it can see', 'freezes what it hits', 'heals you when it hits'])
  })

  it('a number that moved is said as the dealt card says it: from what the gun was, a step ago', () => {
    const { w, people, step, plate } = evening([1], logged)
    const read = (slot: number): string => plate(slot)[1].replaceAll(/[\u00a0\u2003]/g, ' ')
    lay(w, 'heavy', people[0])
    lay(w, 'heavy', people[1])
    const first = '14 → 18 dmg ▲ 1.7 → 1.5/s ▼'
    expect(step()).toBe(`P1 · Got ${called('heavy')}: ${first}`)
    expect(read(1)).toBe(first)
    step()
    lay(w, 'heavy', people[0])
    const second = step()
    expect(second).toMatch(/: 18 → \d+ dmg ▲ 1\.5 → 1\.\d\/s ▼$/)
    expect(read(1), 'and P2 still reads their own').toBe(first)
  })

  it('two gems underfoot at once: the last one stands there, and it is a sum on top of the first', () => {
    const { w, people, step } = evening(undefined, logged)
    lay(w, 'heavy', people[0])
    lay(w, 'heavy', people[0])
    const once = step()
    expect(weaponStack(people[0])!.mods).toEqual([{ id: 'heavy', stacks: 2 }])
    expect(once).toMatch(/: 18 → \d+ dmg/)
  })
})

describe('what is said about it', () => {
  it('alone, player one reads it in the middle, a line for as long as it takes to read', () => {
    vi.useFakeTimers()
    const { w, people, step } = evening(undefined)
    const toast = mount.querySelector<HTMLElement>('[data-role="toast"]')!
    lay(w, 'pierce', people[0])
    expect(step()).toBe(`Got ${called('pierce')}: goes through enemies`)
    vi.advanceTimersByTime(2700)
    expect(toast.style.opacity).toBe('1')
    // Three in a row are not three lines in a row: the next takes its place, and its time.
    lay(w, 'homing', people[0])
    expect(step()).toBe(`Got ${called('homing')}: chases what it can see`)
    vi.advanceTimersByTime(2700 + ESSENCE_MS)
    expect(toast.style.opacity).toBe('1')
    vi.advanceTimersByTime(200)
    expect(toast.style.opacity).toBe('0')
    vi.useRealTimers()
  })

  it('on the way in with something on the gun already: a card behind an element says how often it goes along', () => {
    const { w, people, step } = evening(undefined)
    weaponStack(people[0])!.mods = [{ id: 'frost', stacks: 1 }]
    step()
    lay(w, 'pierce', people[0])
    expect(step()).toBe(`Got ${called('pierce')}: goes through enemies, every 2nd shot`)
  })

  it('a card out of the hand and one off the floor in the same tick: each is counted once', () => {
    const { w, people, step } = evening(undefined)
    people[0].playerCtl!.draft = { offer: ['heavy', 'pierce', 'homing'], cursor: 0, until: w.tick + 1, held: 0 }
    lay(w, 'heavy', people[0])
    const said = step(3)
    expect(weaponStack(people[0])!.mods).toEqual([{ id: 'heavy', stacks: 2 }])
    // Whichever of the two came first, the gun it was found for had the other or had not.
    expect(said).toMatch(/: (14 → 18|18 → \d+) dmg ▲/)
  })

  it('a friend’s on a phone of their own is their news, not ours', () => {
    const { w, people, step, plate } = evening([1])
    const before = plate(1)
    lay(w, 'pierce', people[2])
    expect(step()).toBe('')
    expect(weaponStack(people[2])?.mods).toHaveLength(1)
    expect(plate(1)).toEqual(before)
  })

  it('no use is measured by the hands that found it, not by player one’s', () => {
    const { w, people, step, plate } = evening([1])
    weaponStack(people[1])!.itemId = 'pressureLance'
    people[1].combat!.weapon = 'pressureLance'
    lay(w, 'homing', people[1])
    step()
    expect(plate(1)).toEqual([`Got ${called('homing')}`, 'no effect on melee'])
    lay(w, 'homing', people[0])
    expect(step()).toBe(`P1 · Got ${called('homing')}: chases what it can see`)
    weaponStack(people[0])!.itemId = 'pressureLance'
    people[0].combat!.weapon = 'pressureLance'
    lay(w, 'pierce', people[0])
    expect(step()).toBe(`P1 · Got ${called('pierce')} — no effect on melee`)
  })

  it('one more of what is full already does nothing, and says that', () => {
    const { w, people, step, plate } = evening([1])
    const said: string[][] = []
    for (let i = 0; i < 12 && said.at(-1)?.[1] !== 'MAXED'; i++) {
      lay(w, 'pierce', people[1])
      step()
      said.push(plate(1))
    }
    expect(said.at(-1)).toEqual([called('pierce'), 'MAXED'])
    expect(new Set(said.slice(0, -1).map((s) => s[0]))).toEqual(new Set([`Got ${called('pierce')}`]))
    let mine = ''
    for (let i = 0; i < 12 && !mine.includes('MAXED'); i++) {
      lay(w, 'pierce', people[0])
      mine = step()
    }
    expect(mine).toBe(`P1 · ${called('pierce')} — MAXED`)
  })

  it('the second find takes the place of the first, and has its own two seconds', () => {
    const { w, people, step, plate } = evening([1])
    lay(w, 'frost', people[1])
    step()
    for (let t = 0; t < FOUND_TICKS - 5; t++) step()
    lay(w, 'pierce', people[1])
    step()
    for (let t = 1; t < FOUND_TICKS; t++) {
      expect(plate(1)[0]).toBe(`Got ${called('pierce')}`)
      step()
    }
  })

  it('a slow frame, with the find in the middle of it, reads it all the same', () => {
    const { w, people, step, plate } = evening([1])
    lay(w, 'frost', people[1])
    step(6)
    expect(plate(1)[0]).toBe(`Got ${called('frost')}`)
  })

  it('whoever falls with it in their hands: the fall is what the plate says', () => {
    const { w, people, step, reader, view } = evening([1])
    lay(w, 'frost', people[1])
    step()
    expect(reader.of(view())[0].found?.what).toBe(`Got ${called('frost')}`)
    people[1].health!.hp = 0
    people[1].playerCtl!.downed = { bleedTicks: 600, reviveProgress: 0 }
    step()
    const [p] = reader.of(view())
    expect(p.fall).toBeTruthy()
    const shown = [...mount.querySelector('[data-role=plate]')!.children].filter((e) => (e as HTMLElement).style.display !== 'none').map((e) => e.className)
    expect(shown).toEqual(['sf-life', 'sf-fell'])
  })

  it('whoever is gone for good with it still in their pocket: gone is what the plate says', () => {
    const { w, people, step, reader, view } = evening([1])
    lay(w, 'frost', people[1])
    step()
    expect(reader.of(view())).toHaveLength(1)
    w.entities = w.entities.filter((e) => e !== people[1])
    const [p] = reader.of(view())
    expect([p.fall !== undefined, p.found]).toEqual([true, undefined])
  })

  it('a new run begins with empty hands, and an empty line', () => {
    const { w, people, step, plate, again } = evening([1])
    const before = plate(1)
    lay(w, 'frost', people[1])
    step()
    again()
    w.events = []
    step(0)
    expect(plate(1)).toEqual(before)
  })
})

it('a plate that grows by a line stands clear of the edge on the same frame', () => {
  const real = [HTMLElement.prototype.getBoundingClientRect, 'offsetHeight', 'offsetWidth'].map((k) => (typeof k === 'string' ? Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)! : k))
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    // Only the glass has a size. Nothing else of the HUD is in the way.
    const [right, bottom] = this.dataset.role === 'plates' ? [740, 360] : [0, 0]
    return { left: 0, top: 0, right, bottom, width: right, height: bottom, x: 0, y: 0, toJSON: () => ({}) }
  }
  const lines = (el: HTMLElement): number => [...el.children].filter((e) => (e as HTMLElement).style.display !== 'none').length
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: function (this: HTMLElement) { return lines(this) * 17 } })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 168 })
  try {
    const { w, people, step } = evening([1, 2])
    const plate = mount.querySelector<HTMLElement>('[data-role=plate][data-slot="1"]')!
    const foot = (): number => parseFloat(plate.style.top) + plate.offsetHeight
    const low = foot()
    expect(lines(plate)).toBe(1)
    expect(low, 'close to the edge').toBeGreaterThan(330)
    expect(low).toBeLessThan(360)
    lay(w, 'frost', people[1])
    step()
    expect([lines(plate), foot()]).toEqual([2, low])
    people[1].health!.hp = 0
    people[1].playerCtl!.downed = { bleedTicks: 600, reviveProgress: 0 }
    step()
    expect(foot()).toBe(low)
  } finally {
    HTMLElement.prototype.getBoundingClientRect = real[0] as typeof HTMLElement.prototype.getBoundingClientRect
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', real[1] as PropertyDescriptor)
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', real[2] as PropertyDescriptor)
  }
})

it('on a low glass with three or more, the find stands where the mods stand, and goes again', () => {
  const real = HTMLElement.prototype.getBoundingClientRect
  HTMLElement.prototype.getBoundingClientRect = function () {
    const [w, h] = this.dataset.role === 'plates' ? [740, 360] : [168, 34]
    return { left: 0, top: 0, right: w, bottom: h, width: w, height: h, x: 0, y: 0, toJSON: () => ({}) }
  }
  try {
    const { w, people, step } = evening([1, 2])
    const parts = (): string[] =>
      [...mount.querySelector('[data-role=plate][data-slot="1"]')!.children].flatMap((e, i) => ((e as HTMLElement).style.display === 'none' ? [] : [['life', 'gun', 'purse', 'mods', 'things', 'fell'][i]]))
    expect(parts()).toEqual(['life'])
    lay(w, 'frost', people[1])
    step()
    expect(parts()).toEqual(['life', 'gun'])
    for (let t = 0; t < FOUND_TICKS; t++) step()
    expect(parts()).toEqual(['life', 'mods'])
  } finally {
    HTMLElement.prototype.getBoundingClientRect = real
  }
})
