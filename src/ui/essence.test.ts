// @vitest-environment happy-dom
//
// Nineteen things that went down on one night. The rare ones are named when somebody
// picks them up, once; the others wait for a finger.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEventLog } from '../app/eventLog'
import { HostSession } from '../app/hostSession'
import type { RenderView } from '../app/session'
import { MODS } from '../game/data/mods'
import { makeEntity, type Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { weaponStack } from '../game/systems/inventory'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { addEntity } from '../game/world'
import { createEssences, ESSENCE_MS, ESSENCE_OF } from './essence'
import { buildInfoCard } from './inspectModel'
import { createOverlay } from './overlay'
import { FOUND_TICKS } from './plateModel'
import { createScreens } from './screens'

const all = Object.values(MODS)
const rare = all.filter((m) => m.rarity !== 'common')
const common = all.filter((m) => m.rarity === 'common')
const line = (id: string): string => `${ESSENCE_OF}: ${MODS[id].essence}`

describe('what they were', () => {
  it.each(all.map((m) => [m.id, m.essence]))('%s: %s', (_, essence) => {
    expect(essence.split(' ').length, 'five words, as the lore has it').toBeLessThanOrEqual(5)
    expect(essence.length, 'one line on the smallest phone').toBeLessThanOrEqual(34)
    expect(essence, 'it goes on from “essence of:”').toMatch(/^(a|the|keys|swamp|thirty) /)
    expect(essence).not.toMatch(/[.!"<>&]|\s\s|'/)
  })
  it('no two of them are the same thing', () => {
    expect(new Set(all.map((m) => m.essence)).size).toBe(all.length)
  })
  it('there are both kinds', () => {
    expect(rare.length).toBeGreaterThan(5)
    expect(common.length).toBeGreaterThan(3)
  })
})

describe('who is told', () => {
  it('a rare thing says it once a run, and again in the next', () => {
    const essences = createEssences()
    expect(essences.of({ runEpoch: 1 }, 'homing')).toBe(line('homing'))
    expect(essences.of({ runEpoch: 1 }, 'homing')).toBeUndefined()
    expect(essences.of({ runEpoch: 1 }, 'frost'), 'each has its own').toBe(line('frost'))
    expect(essences.of({ runEpoch: 2 }, 'homing')).toBe(line('homing'))
  })
  it('a common thing keeps it to itself', () => {
    const essences = createEssences()
    for (const m of common) expect(essences.of({ runEpoch: 1 }, m.id)).toBeUndefined()
  })
  it.each(['', 'nonesuch', 'constructor', '__proto__', 'toString'])('a thing nobody has heard of (%j): silence', (id) => {
    expect(createEssences().of({ runEpoch: 1 }, id)).toBeUndefined()
  })
})

describe('under a find', () => {
  let mount: HTMLElement
  beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML = ''
    mount = document.createElement('div')
    document.body.appendChild(mount)
  })
  afterEach(() => void vi.useRealTimers())

  const dive = (sofa?: number[]) => {
    const w = worldFromRows(walledRoom(30, 12), { floor: 3, hostile: false })
    const people = [0, 1].map((slot) => spawnPlayer(w, slot, 4.5 + slot * 8, 5.5))
    const screens = createScreens(mount)
    const log = createEventLog()
    let runEpoch = 1
    const step = (): void => {
      runTicks(w, new Map(), 1)
      log.afterTick(w.tick, w.events)
      const view: RenderView = { entities: w.entities, events: w.events, eventLog: log.entries, tick: w.tick, runEpoch, level: w.level, floor: w.floor, missionText: '', missionComplete: false, gameOver: false, self: people[0], ...(sofa && { sofa }) }
      screens.update(view)
    }
    const find = (modId: string, who: Entity = people[0]): void => {
      const e = makeEntity('pickup', `mod.${modId}`, who.pos.x, who.pos.y, 0.3)
      e.pickup = { itemId: modId, qty: 1 }
      addEntity(w, e)
      step()
    }
    const toast = mount.querySelector<HTMLElement>('[data-role=toast]')!
    const whisper = (): string | undefined => mount.querySelector<HTMLElement>('[data-role=essence]')?.textContent ?? undefined
    step()
    return { people, step, find, toast, whisper, again: () => void runEpoch++ }
  }

  it('a rare one: what it does stays the first line, and what it was stands beneath, a second longer', () => {
    const { find, toast, whisper } = dive()
    find('homing')
    expect(toast.firstChild!.textContent).toBe(`Got ${MODS.homing.icon} Homing: chases what it can see`)
    expect(whisper()).toBe(line('homing'))
    expect(toast.contains(mount.querySelector('[data-role=essence]')), 'they go together').toBe(true)
    vi.advanceTimersByTime((FOUND_TICKS * 1000) / 30 + ESSENCE_MS - 50)
    expect(toast.style.opacity).toBe('1')
    vi.advanceTimersByTime(100)
    expect(toast.style.opacity).toBe('0')
  })

  it('a common one: the line it always had, for as long as it always stood', () => {
    const { find, toast, whisper } = dive()
    find('pierce')
    expect(whisper()).toBeUndefined()
    expect(toast.textContent).toBe(`Got ${MODS.pierce.icon} Piercing: goes through enemies`)
    vi.advanceTimersByTime((FOUND_TICKS * 1000) / 30 + 50)
    expect(toast.style.opacity).toBe('0')
  })

  it('the second of a kind says only what it does; the next run has forgotten', () => {
    const { find, whisper, again, people } = dive()
    find('bounce')
    expect(whisper()).toBe(line('bounce'))
    find('bounce')
    expect(whisper()).toBeUndefined()
    again()
    weaponStack(people[0])!.mods = []
    find('bounce')
    expect(whisper()).toBe(line('bounce'))
  })

  it('the next news takes the whole place: no whisper is left under somebody else’s words', () => {
    const { find, toast, whisper } = dive()
    find('homing')
    find('pierce')
    expect(whisper()).toBeUndefined()
    expect(toast.textContent).not.toContain(ESSENCE_OF)
  })

  it('of no use to these hands: they read why, and the whisper is kept for when it is', () => {
    const { find, whisper, people, toast } = dive()
    const gun = weaponStack(people[0])!
    const [was, held] = [gun.itemId, people[0].combat!.weapon]
    gun.itemId = people[0].combat!.weapon = 'pressureLance'
    find('homing')
    expect(toast.textContent).toContain('no effect on melee')
    expect(whisper()).toBeUndefined()
    gun.itemId = was
    people[0].combat!.weapon = held
    gun.mods = []
    find('homing')
    expect(whisper()).toBe(line('homing'))
  })

  it('a friend’s find is told to the friend', () => {
    const { find, whisper, people } = dive()
    find('homing', people[1])
    expect(whisper()).toBeUndefined()
    find('homing')
    expect(whisper()).toBe(line('homing'))
  })
})

describe('under a finger', () => {
  const card = (id: string) => {
    const e = makeEntity('pickup', `mod.${id}`, 3, 3, 0.3)
    e.pickup = { itemId: id, qty: 1 }
    return buildInfoCard(e, {})
  }
  it.each(all.map((m) => m.id))('%s says it to whoever asks, as often as they ask', (id) => {
    for (let i = 0; i < 2; i++) expect(card(id).essence).toBe(line(id))
  })
  it('it stands at the foot of the whole card, in one line, and not on the little one', () => {
    document.body.innerHTML = ''
    const [mount, ui] = [document.createElement('div'), document.createElement('div')]
    for (const layer of [mount, ui]) {
      Object.defineProperties(layer, { clientWidth: { value: 740 }, clientHeight: { value: 360 } })
      document.body.append(layer)
    }
    const session = new HostSession(1, { sample: emptyInput })
    const w = (session.world = worldFromRows(walledRoom(24, 14), { seed: 5 }))
    const gem = makeEntity('pickup', 'mod.bulk', 12.5, 6.5, 0.3)
    gem.pickup = { itemId: 'bulk', qty: 1 }
    addEntity(w, gem)
    const overlay = createOverlay(mount, () => ({ x: 12.5, y: 6.5, zoom: 1, screenW: 740, screenH: 360 }), { cardMount: ui })
    const read = (mode: 'chip' | 'card'): HTMLElement => {
      overlay.update(session.renderView())
      overlay.inspectAt(mode, 370, 180)
      overlay.update(session.renderView())
      return ui.querySelector<HTMLElement>('.inspect-card')!
    }
    expect(read('chip').textContent).toContain(MODS.bulk.name)
    expect(read('chip').textContent).not.toContain(ESSENCE_OF)
    const card = read('card')
    expect(card.lastElementChild!.textContent).toBe(line('bulk'))
    expect(card.lastElementChild!.childElementCount).toBe(0)
    // Somebody else was quicker: what it was goes with it.
    gem.dead = true
    overlay.update(session.renderView())
    expect(card.textContent).not.toContain(ESSENCE_OF)
  })
  it('a thing that was never anything else says nothing', () => {
    for (const id of ['rivetDriver', 'grenade', 'bandage', 'nonesuch']) expect(card(id).essence).toBeUndefined()
  })
})
