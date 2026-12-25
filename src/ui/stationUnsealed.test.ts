// @vitest-environment happy-dom
//
// One lock gives, and every other door in the station goes with it. For a long time
// the station kept that to itself: the sim said so on the tick it happened, and no
// screen was listening. Both ends here are real sessions with real screens on them,
// so what is read is what a player reads.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { coopRig, FRAME, type CoopRig } from '../app/earshotTestkit'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { populateWorld } from '../game/populate'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { detonate } from '../game/systems/combat'
import { setupFloor } from '../game/systems/missions'
import { runTicks } from '../game/testkit'
import { emptyInput } from '../game/types'
import { createWorld, tickWorld, type World } from '../game/world'
import { unsealedText } from './missionModel'
import { createScreens } from './screens'

const TICK = 2 * FRAME
/** A bare floor and the seed it grew from. Whoever starts the run furnishes it. */
type Site = readonly [seed: number, floor: number]
const furnished = ([seed, n]: Site): World => {
  const w = createWorld(seed, n)
  populateWorld(w)
  setupFloor(w)
  return w
}
/** The first floor `n` whose target room hides behind this kind of seal. */
const sealedBy = (kind: 'power' | 'keycard', n: number): Site => {
  for (let seed = 1; seed <= 60; seed++) if (gateOf(furnished([seed, n])).door!.sealKind === kind) return [seed, n]
  throw new Error(`no ${kind} gate on floor ${n}`)
}
const PLAIN: Site = [7, 1]
const gateOf = (w: World): Entity => w.byId.get(w.mission.objectiveDoorId!)!
const others = (w: World): Entity[] => w.entities.filter((e) => e.door && !e.dead && e.id !== w.mission.objectiveDoorId)
const shut = (w: World): number => others(w).filter((e) => !e.door!.open).length
const player = (w: World): Entity => w.entities.find((e) => e.playerCtl)!

/** A screen on the end of a session, and what its banner says. */
const screenOn = (device: CoopRig['host']): { says: () => string; blank: () => void } => {
  const mount = document.createElement('div')
  document.body.appendChild(mount)
  const screens = createScreens(mount)
  device.readers.push((view) => screens.update(view))
  const banner = mount.querySelector<HTMLElement>('[data-role="banner"]')!
  return { says: () => banner.textContent, blank: () => (banner.textContent = '') }
}

/** Host and guest on a floor, both looking at it. */
const crew = async ([seed, n]: Site, late = false) => {
  const rig = await coopRig({ makeWorld: () => createWorld(seed, n), late })
  const [host, guest] = [screenOn(rig.host), screenOn(rig.guest)]
  const step = async (n = 1): Promise<void> => {
    for (let i = 0; i < n; i++) {
      rig.host.frame(TICK)
      await rig.deliver()
      rig.guest.frame(TICK)
    }
  }
  await step(6)
  host.blank()
  guest.blank()
  return { rig, w: rig.hostSession.world, host, guest, step }
}

/** The last tick of a lockpick, left for the real channel to finish. */
const pick = (w: World): void => {
  const [gate, p] = [gateOf(w), player(w)]
  Object.assign(p.pos, gate.pos)
  Object.assign(p.prevPos, gate.pos)
  p.playerCtl!.channel = { kind: 'lockpick', targetId: gate.id, ticksLeft: 1, total: 60 }
}
const blast = (w: World): void => {
  const gate = gateOf(w)
  detonate(w, gate.pos.x, gate.pos.y, 1.8, 40, player(w).id)
}
/** A power cut leaves its hatch shut and only takes the lock off it. */
const cut = (w: World): void => {
  w.powerCut[gateOf(w).door!.wing!] = true
}
/** The prize, in hand. */
const take = (w: World): void => {
  expect(w.mission.template).toBe('steal')
  player(w).loadout!.inventory.push({ itemId: 'canister', qty: 1 })
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('the line itself', () => {
  it('counts the doors, and knows one from many', () => {
    expect(unsealedText(49)).toBe('STATION UNSEALED — 49 DOORS OPENED')
    expect(unsealedText(1)).toBe('STATION UNSEALED — 1 DOOR OPENED')
  })
  it('claims no doors when a thorough crew had left none to open', () => {
    expect(unsealedText(0)).toBe('ALARM 3/3 — TARGET ROOM UNLOCKED')
  })
})

describe('the target room unlocks', () => {
  for (const [how, site, open, ajar] of [
    ['picked', PLAIN, pick, true],
    ['blown', sealedBy('keycard', 3), blast, true],
    ['cut off from power, and still shut', sealedBy('power', 5), cut, false],
  ] as const) {
    it(`${how}: host and guest are both told how many doors just opened`, async () => {
      const { w, host, guest, step } = await crew(site)
      const before = shut(w)
      expect(before).toBeGreaterThan(3)
      open(w)
      await step(2)
      expect(shut(w)).toBe(0)
      expect(gateOf(w).door).toMatchObject({ locked: false, open: ajar })
      expect(w.alarm).toBe(3)
      expect(host.says()).toBe(`STATION UNSEALED — ${before} DOORS OPENED`)
      expect(guest.says()).toBe(host.says())
    })
  }

  it('with every other door already open, neither is told that doors opened', async () => {
    const { w, host, guest, step } = await crew(PLAIN)
    for (const d of others(w)) Object.assign(d.door!, { open: true, locked: false, overgrown: false })
    pick(w)
    await step(2)
    expect(host.says()).toBe('ALARM 3/3 — TARGET ROOM UNLOCKED')
    expect(guest.says()).toBe(host.says())
  })

  it('is said once: shutting that door and opening it again says nothing', async () => {
    const { w, host, guest, step } = await crew(PLAIN)
    pick(w)
    await step(2)
    expect(host.says()).toContain('UNSEALED')
    host.blank()
    guest.blank()
    for (let i = 0; i < 4; i++) {
      gateOf(w).door!.open = !gateOf(w).door!.open
      await step(3)
    }
    expect([host.says(), guest.says()]).toEqual(['', ''])
  })

  it('any other door is just a door', async () => {
    const { w, host, guest, step } = await crew(PLAIN)
    const d = others(w).find((e) => !e.door!.open)!
    Object.assign(d.door!, { open: true, locked: false })
    await step(4)
    expect([host.says(), guest.says()]).toEqual(['', ''])
  })
})

describe('what else the banner has to say', () => {
  it('taking the prize still gets the last word', async () => {
    const { w, host, guest, step } = await crew(PLAIN)
    pick(w)
    await step(2)
    take(w)
    await step(2)
    expect(host.says()).toBe('STATION ALERT — GET TO THE LAUNCH BAY')
    expect(guest.says()).toBe(host.says())
  })

  it('a prize taken with that door still shut is one alarm, not two', async () => {
    const { w, host, guest, step } = await crew(PLAIN)
    const said: string[] = []
    take(w)
    for (let i = 0; i < 6; i++) {
      await step()
      said.push(host.says(), guest.says())
    }
    expect(said.filter((s) => s.includes('UNSEALED'))).toEqual([])
    expect(host.says()).toBe('STATION ALERT — GET TO THE LAUNCH BAY')
  })

  it('a prize taken on the very tick the door gives: the last word is still the way out', async () => {
    const { w, host, guest, step } = await crew(PLAIN)
    pick(w)
    take(w)
    await step(2)
    expect(host.says()).toBe('STATION ALERT — GET TO THE LAUNCH BAY')
    expect(guest.says()).toBe(host.says())
  })

  it('a guest who comes aboard afterwards is not told old news', async () => {
    const { rig, w, host, guest, step } = await crew(PLAIN, true)
    pick(w)
    await step(2)
    expect(host.says()).toContain('UNSEALED')
    await step(30)
    await rig.join()
    await step(10)
    expect(guest.says()).not.toContain('UNSEALED')
  })
})

describe('a world put down and picked up on the tick before', () => {
  it('counts the same doors as the one that never stopped', () => {
    const w = furnished(sealedBy('power', 5))
    spawnPlayer(w, 0, w.level.spawn.x, w.level.spawn.y)
    runTicks(w, new Map([[0, emptyInput()]]), 5)
    const twin = deserializeWorld(serializeWorld(w))
    const count = (v: World): number[] => {
      cut(v)
      tickWorld(v, new Map([[0, emptyInput()]]))
      return v.events.flatMap((e) => (e.type === 'doorsReleased' ? [e.count] : []))
    }
    const heard = count(w)
    expect(heard).toHaveLength(1)
    expect(count(twin)).toEqual(heard)
  })
})
