// @vitest-environment happy-dom
//
// Something hums on the floor of the pump room. Whoever steps on it first has it, and
// until now only one of them was ever told what it was.
import { beforeEach, describe, expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import { MODS } from '../game/data/mods'
import { makeEntity, type Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { weaponStack } from '../game/systems/inventory'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { addEntity, type World } from '../game/world'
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
/** `sofa`: who else plays on this screen. */
const evening = (sofa: number[] | undefined) => {
  const w = worldFromRows(walledRoom(24, 12), { floor: 3, hostile: false })
  const people = [0, 1, 2].map((slot) => spawnPlayer(w, slot, 4.5 + slot * 6, 5.5))
  const screens = createScreens(mount)
  const toast = mount.querySelector<HTMLElement>('[data-role="toast"]')!
  const step = (): string => {
    toast.textContent = ''
    runTicks(w, new Map(), 1)
    const view: RenderView = { entities: w.entities, events: w.events, tick: w.tick, runEpoch: 1, level: w.level, floor: w.floor, missionText: '', missionComplete: false, gameOver: false, self: people[0], ...(sofa && { sofa }) }
    screens.update(view)
    return toast.textContent
  }
  step()
  return { w, people, step }
}

describe('a mod on the floor', () => {
  it('player two walks over it, and it says so, and whose it is', () => {
    const { w, people, step } = evening([1])
    lay(w, 'frost', people[1])
    expect(step()).toBe(`P2 · Got ${MODS.frost.icon} ${MODS.frost.name}!`)
    expect(weaponStack(people[1])?.mods).toHaveLength(1)
    expect(weaponStack(people[0])?.mods ?? []).toHaveLength(0)
    expect(step()).toBe('')
  })

  it('and player one is called by name as well, while somebody sits beside them', () => {
    const { w, people, step } = evening([1])
    lay(w, 'pierce', people[0])
    expect(step()).toBe(`P1 · Got ${MODS.pierce.icon} ${MODS.pierce.name}!`)
  })

  it('alone it is said as it always was', () => {
    const { w, people, step } = evening(undefined)
    lay(w, 'pierce', people[0])
    expect(step()).toBe(`Got ${MODS.pierce.icon} ${MODS.pierce.name}!`)
  })

  it('a friend’s on a phone of their own is their news, not ours', () => {
    for (const sofa of [undefined, [1]]) {
      const { w, people, step } = evening(sofa)
      lay(w, 'pierce', people[2])
      expect(step(), `${sofa}`).toBe('')
      expect(weaponStack(people[2])?.mods).toHaveLength(1)
    }
  })

  it('what is no use is measured by the hands that found it, not by player one’s', () => {
    const { w, people, step } = evening([1])
    weaponStack(people[1])!.itemId = 'pressureLance'
    people[1].combat!.weapon = 'pressureLance'
    lay(w, 'homing', people[1])
    expect(step()).toBe(`P2 · Got ${MODS.homing.icon} ${MODS.homing.name} — no effect on melee`)
    lay(w, 'homing', people[0])
    expect(step()).toBe(`P1 · Got ${MODS.homing.icon} ${MODS.homing.name}!`)
  })

  it('one more of what is full already does nothing, and says that', () => {
    const { w, people, step } = evening([1])
    const said: string[] = []
    for (let i = 0; i < 12 && !said.at(-1)?.includes('MAXED'); i++) {
      lay(w, 'pierce', people[1])
      said.push(step())
    }
    expect(said.at(-1)).toBe(`P2 · ${MODS.pierce.icon} ${MODS.pierce.name} — MAXED`)
    expect(new Set(said.slice(0, -1))).toEqual(new Set([`P2 · Got ${MODS.pierce.icon} ${MODS.pierce.name}!`]))
  })
})
