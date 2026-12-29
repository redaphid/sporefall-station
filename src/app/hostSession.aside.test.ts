// "Where is Bo?" "At home." "And who is that, in the corridor, with the hounds round her?"
// Nobody. She is not in the corridor. She comes in by the door you came in by, when
// somebody picks up her controller.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { keycardId } from '../game/data/items'
import { bodyFitsAt } from '../game/spawnPlacement'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { kill } from '../game/systems/combat'
import { arm, expectWorldEqual } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import { tickWorld, type World } from '../game/world'
import type { CoopSample } from '../input/gamepadCoop'
import { HostSession } from './hostSession'

const CARD = keycardId('wing2', 'cold store')
type Kept = [slot: number, scrip: number]

/** A sofa. `press(1)`: the second controller is picked up. */
const sofa = () => {
  let joins: number[] = []
  const held = new Map<number, InputCmd>()
  const coop = { sample: (): CoopSample => ({ inputs: held, joins: joins.splice(0), leaves: [], pauses: [] }) as unknown as CoopSample }
  const s = new HostSession(7, { sample: () => emptyInput() }, coop, 'normal')
  const press = (slot: number): void => {
    joins = [slot]
    held.set(slot, emptyInput())
    s.tick()
  }
  const run = (n: number): void => {
    for (let i = 0; i < n; i++) s.tick()
  }
  const body = (slot: number): Entity | undefined => s.world.entities.find((e) => e.playerCtl?.playerId === slot)
  const here = (): Kept[] => s.world.entities.flatMap((e): Kept[] => (e.playerCtl ? [[e.playerCtl.playerId, e.playerCtl.cash]] : [])).sort(([a], [b]) => a - b)
  const quiet = (): void => {
    for (const e of s.world.entities) if (e.ai) e.dead = true
  }
  const lift = (): void => {
    const { exit } = s.world.level
    s.world.mission.exitUnlocked = true
    s.self.pos = { x: exit.x + 0.5, y: exit.y + 0.5 }
    s.tick()
    quiet()
    for (const e of s.world.entities) if (e.playerCtl) delete e.playerCtl.draft
  }
  return { s, press, run, body, here, quiet, lift }
}
const reload = (w: World): World => deserializeWorld(serializeWorld(w))

/** `n` played, each with their slot plus fifty in scrip, two mods and some grenades. */
const played = (n: number, before?: (w: World, crew: Entity[]) => void): World => {
  const t = sofa()
  for (let i = 0; i < n; i++) t.press(i)
  const crew = Array.from({ length: n }, (_, slot) => t.body(slot)!)
  for (const e of crew) {
    e.playerCtl!.cash = 50 + e.playerCtl!.playerId
    arm(e, 'rivetDriver').mods = [{ id: 'explosive', stacks: 1 + e.playerCtl!.playerId }]
    e.loadout!.inventory.push({ itemId: 'grenade', qty: 2 })
  }
  before?.(t.s.world, crew)
  return reload(t.s.world)
}
/** The run opened again. */
const opened = (w: World) => {
  const t = sofa()
  t.s.resume(w)
  return t
}

describe('a run for two, opened by one', () => {
  it('player two is not in it, nor waited for, nor dead', () => {
    const t = opened(played(2))
    t.quiet()
    t.run(60)
    expect(t.here()).toEqual([[0, 50]])
    expect([t.s.world.gameOver, t.s.renderView().out, t.s.world.went?.players ?? 0]).toEqual([false, [], 0])
    expect(t.s.world.aside).toHaveLength(1)
    expect(t.s.world.byId.has(t.s.world.aside![0].id)).toBe(false)
  })

  it('player two is picked up: beside player one, with all they had, and safe for the first seconds', () => {
    const saved = played(2)
    const was = structuredClone(saved.entities.find((e) => e.playerCtl?.playerId === 1)!)
    const t = opened(saved)
    t.quiet()
    t.run(200)
    t.press(1)
    const bo = t.body(1)!
    expect(bo.id).toBe(was.id)
    expect([bo.loadout, bo.playerCtl!.cash, bo.health!.hp]).toEqual([was.loadout, 51, was.health!.hp])
    expect(Math.hypot(bo.pos.x - t.s.self.pos.x, bo.pos.y - t.s.self.pos.y)).toBeLessThan(2.5)
    expect(bodyFitsAt(t.s.world.level, bo.pos.x, bo.pos.y)).toBe(true)
    expect(bo.health!.iframes).toBeGreaterThan(60)
    expect([t.s.world.aside, t.s.world.byId.get(bo.id)]).toEqual([undefined, bo])
    t.press(1)
    t.run(30)
    expect(t.here()).toEqual([[0, 50], [1, 51]])
  })

  it('wherever player one happens to stand, it is never into a wall', () => {
    const t = opened(played(2))
    t.quiet()
    const w = t.s.world
    let tried = 0
    for (let y = 1; y < w.level.h; y += 3) {
      for (let x = 1; x < w.level.w; x += 5) {
        if (!bodyFitsAt(w.level, x + 0.5, y + 0.5)) continue
        const again = opened(reload(w))
        again.s.self.pos = { x: x + 0.5, y: y + 0.5 }
        again.press(1)
        const { pos } = again.body(1)!
        expect(bodyFitsAt(w.level, pos.x, pos.y), `${x},${y}`).toBe(true)
        if (++tried === 40) return
      }
    }
  })

  it('player one takes the lift alone, twice, and player two is picked up down there', () => {
    const t = opened(played(2, (_, [, bo]) => {
      bo.health!.hp = 5
      bo.loadout!.inventory.push({ itemId: 'canister', qty: 1 })
    }))
    t.lift()
    t.lift()
    expect([t.s.world.floor, t.here(), t.s.world.aside?.length]).toEqual([3, [[0, 50]], 1])
    t.press(1)
    expect(t.here()).toEqual([[0, 50], [1, 51]])
    expect(t.body(1)!.loadout!.inventory.map((s) => [s.itemId, s.mods?.[0].stacks])).toEqual([['rivetDriver', 2], ['grenade', undefined]])
    expect(t.body(1)!.health!.hp, 'a new floor does them the good it does anybody').toBe(t.body(1)!.health!.max / 2)
    expect(Math.hypot(t.body(1)!.pos.x - t.s.self.pos.x, t.body(1)!.pos.y - t.s.self.pos.y)).toBeLessThan(2.5)
  })

  it('another world put in its place owes nobody a seat', () => {
    const t = opened(played(2))
    t.s.playAuthored(() => played(2))
    t.run(3)
    expect(t.here()).toHaveLength(2)
  })

  it('the only keycard was on player two: player one has it, once, and no gun changes hands', () => {
    const t = opened(played(2, (_, [, bo]) => {
      const ld = bo.loadout!
      const gun = ld.inventory.find((s) => s.itemId === 'rivetDriver')!
      ld.inventory.unshift({ itemId: CARD, qty: 1 })
      ld.activeSlot = ld.inventory.indexOf(gun)
    }))
    const has = (e: Entity) => e.loadout!.inventory.map((s) => s.itemId)
    expect(has(t.s.self)).toEqual(['rivetDriver', 'grenade', CARD])
    t.press(1)
    expect(has(t.body(1)!)).toEqual(['rivetDriver', 'grenade'])
    const { inventory, activeSlot } = t.body(1)!.loadout!
    expect(inventory[activeSlot]?.itemId).toBe('rivetDriver')
  })

  it('closed and opened again without them: still kept, and still whole', () => {
    let w = played(2)
    for (let i = 0; i < 4; i++) {
      const t = opened(w)
      t.quiet()
      t.run(20)
      w = reload(t.s.world)
      expectWorldEqual(w, t.s.world)
    }
    const t = opened(w)
    t.press(1)
    expect(t.here()).toEqual([[0, 50], [1, 51]])
  })

  it('player one is down: up again alone, as anybody who plays alone', () => {
    const t = opened(played(2))
    t.quiet()
    t.s.world.revivesLeft = 1
    kill(t.s.world, t.s.self)
    t.run(30 * 30 + 2)
    expect([t.s.world.gameOver, t.s.self.playerCtl!.downed]).toEqual([false, undefined])
  })

  it('player one is dead for good: that is the end, and "Run it back" is for whoever is there', () => {
    const t = opened(played(2))
    t.quiet()
    t.s.world.revivesLeft = 0
    kill(t.s.world, t.s.self)
    t.run(2)
    expect(t.s.world.gameOver).toBe(true)
    t.s.restart()
    t.run(2)
    expect([t.here(), t.s.world.aside]).toEqual([[[0, 0]], undefined])
    t.press(1)
    expect(t.here()).toEqual([[0, 0], [1, 0]])
  })

  it('player two was on the floor when it was closed: on the floor beside player one, who gets them up', () => {
    const t = opened(played(2, (w, [, bo]) => {
      w.revivesLeft = 2
      kill(w, bo)
    }))
    t.quiet()
    t.run(30 * 40)
    expect(t.s.world.gameOver).toBe(false)
    t.press(1)
    expect(t.body(1)!.playerCtl!.downed).toBeDefined()
    t.run(200)
    expect(t.body(1)!.playerCtl!.downed).toBeUndefined()
  })
})

describe('more than two of them', () => {
  it('each comes in on their own controller, and nobody for somebody else', () => {
    const t = opened(played(4))
    t.quiet()
    t.press(2)
    expect(t.here()).toEqual([[0, 50], [2, 52]])
    // Closed now: whoever plays moves up, and those set aside come after them.
    const again = opened(reload(t.s.world))
    expect(again.here()).toEqual([[0, 50]])
    for (const slot of [1, 2, 3]) again.press(slot)
    expect(again.here()).toEqual([[0, 50], [1, 52], [2, 51], [3, 53]])
  })
})

it('dead when it was closed, and nobody there when the lift lets them out: set aside as well', () => {
  const saved = played(2, (w, [, bo]) => {
    w.revivesLeft = 0
    kill(w, bo)
    tickWorld(w, new Map())
  })
  const t = opened(saved)
  expect(t.s.renderView().out).toEqual([1])
  t.lift()
  expect([t.here(), t.s.renderView().out, t.s.world.aside?.length]).toEqual([[[0, 50]], [], 1])
  t.press(1)
  expect(t.here()).toEqual([[0, 50], [1, 0]])
  expect(t.body(1)!.loadout!.inventory).toEqual([{ itemId: 'rivetDriver', qty: 1 }])
})

it('but whoever holds a controller when it goes dark in the middle of the run stays where they are', () => {
  const t = sofa()
  t.press(0)
  t.press(1)
  t.quiet()
  t.run(100)
  expect(t.here()).toHaveLength(2)
  t.lift()
  expect([t.here().length, t.s.world.aside]).toEqual([2, undefined])
})
