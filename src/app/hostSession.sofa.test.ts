// "Run it back?" "Run it back." And then only one of them landed.
//
// The other tests of a new run hand the session a list of who joins and when. These use
// the real controllers (input/gamepadCoop.ts), which say it once, the first time.

import { describe, expect, it } from 'vitest'
import { levelChecksum } from '../game/levelgen/level'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { emptyInput } from '../game/types'
import { createGamepadCoop } from '../input/gamepadCoop'
import { HostSession } from './hostSession'

const A = 0
const table = (opening = false) => {
  const pads: (Gamepad | null)[] = []
  const axes = (i: number): number[] => pads[i]!.axes as unknown as number[]
  const plug = (i: number): void => {
    pads[i] = {
      index: i,
      id: 'pad',
      mapping: 'standard',
      connected: true,
      timestamp: 0,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    } as unknown as Gamepad
  }
  const s = new HostSession(7, { sample: () => emptyInput() }, createGamepadCoop(() => pads), 'normal', opening)
  const press = (i: number, on: boolean): void => {
    ;(pads[i]!.buttons as unknown as { pressed: boolean; value: number }[])[A] = { pressed: on, value: on ? 1 : 0 }
  }
  const join = (i: number): void => {
    plug(i)
    s.tick()
    press(i, true)
    s.tick()
    press(i, false)
    s.tick()
  }
  const slots = (): number[] => s.world.entities.flatMap((e) => (e.playerCtl && !e.dead ? [e.playerCtl.playerId] : []))
  return { s, pads, axes, press, join, slots }
}
const wipe = (s: HostSession): void => {
  s.world.revivesLeft = 0
  for (const e of s.world.entities) if (e.playerCtl) Object.assign(e, { dead: true, health: { ...e.health!, hp: 0 } })
  s.tick()
  expect(s.world.gameOver).toBe(true)
}

describe('the next run is for everybody who holds a controller', () => {
  it.each([
    ['Run it back', undefined],
    ['New seed', 99],
  ])('%s: both land, and both can walk', (_, seed) => {
    const { s, axes, join, slots } = table()
    join(0)
    join(1)
    expect(slots()).toEqual([0, 1])
    wipe(s)
    s.restart(seed)
    s.tick()
    expect(slots()).toEqual([0, 1])
    const two = s.world.entities.find((e) => e.playerCtl?.playerId === 1)!
    expect(two.playerCtl!.downed).toBeUndefined()
    expect(two.health!.hp).toBe(two.health!.max)
    const from = { ...two.pos }
    axes(1)[0] = 1
    for (let i = 0; i < 20; i++) s.tick()
    axes(1)[0] = 0
    axes(1)[1] = 1
    for (let i = 0; i < 20; i++) s.tick()
    expect(Math.hypot(two.pos.x - from.x, two.pos.y - from.y)).toBeGreaterThan(0.3)
  })

  it('three times over, with four of them', () => {
    const { s, join, slots } = table()
    for (const i of [0, 1, 2, 3]) join(i)
    for (let i = 0; i < 3; i++) {
      wipe(s)
      s.restart()
      s.tick()
      s.tick()
      expect(slots()).toEqual([0, 1, 2, 3])
    }
  })

  it('with the opening hand: everybody gets one again', () => {
    const { s, join } = table(true)
    join(0)
    join(1)
    s.restart()
    s.tick()
    expect(s.world.entities.filter((e) => e.playerCtl).map((e) => !!e.playerCtl!.draft)).toEqual([true, true])
  })

  it('one who went home stays home, and one who only plugged in has not asked yet', () => {
    const { s, pads, press, join, slots } = table()
    join(0)
    join(1)
    join(2)
    pads[1] = null
    s.tick()
    s.restart()
    s.tick()
    expect(slots()).toEqual([0, 2])
    press(2, true)
    s.tick()
    expect(slots()).toEqual([0, 2])
  })

  it.each([0, 1])('dead for good is not back because their thumb still moves: player %i', (slot) => {
    const { s, press, join, slots } = table()
    join(0)
    join(1)
    const gone = s.world.entities.find((e) => e.playerCtl?.playerId === slot)!
    s.world.entities.splice(s.world.entities.indexOf(gone), 1)
    s.world.byId.delete(gone.id)
    for (let i = 0; i < 30; i++) {
      press(slot, i % 2 === 0)
      s.tick()
    }
    expect(slots()).toEqual([1 - slot])
  })
})

describe('who stopped it, and who is sitting here', () => {
  const START = 9
  const start = (r: ReturnType<typeof table>, i: number): void => {
    const buttons = r.pads[i]!.buttons as unknown as { pressed: boolean; value: number }[]
    for (const on of [true, false]) {
      buttons[START] = { pressed: on, value: on ? 1 : 0 }
      r.s.tick()
    }
  }

  it('the one whose Start it was, and nobody once it goes on or somebody else stops it', () => {
    const r = table()
    for (const i of [0, 1, 2]) r.join(i)
    expect([r.s.isPaused, r.s.pausedBy]).toEqual([false, undefined])
    for (const who of [2, 0, 1]) {
      start(r, who)
      expect([r.s.isPaused, r.s.pausedBy]).toEqual([true, who])
      start(r, (who + 1) % 3) // anybody may let it go on
      expect([r.s.isPaused, r.s.pausedBy]).toEqual([false, undefined])
    }
    start(r, 1)
    r.s.isPaused = false // Resume, with a finger
    expect(r.s.pausedBy).toBeUndefined()
    r.s.isPaused = true // Escape
    expect(r.s.pausedBy).toBeUndefined()
    start(r, 1)
    start(r, 1)
    r.s.restart()
    expect([r.s.isPaused, r.s.pausedBy]).toEqual([false, undefined])
  })

  it('two of them in the same breath: it stops once, for the first', () => {
    const r = table()
    for (const i of [0, 1, 2]) r.join(i)
    const both = (on: boolean): void => {
      for (const i of [1, 2]) (r.pads[i]!.buttons as unknown as { pressed: boolean; value: number }[])[START] = { pressed: on, value: on ? 1 : 0 }
      r.s.tick()
    }
    both(true)
    both(false)
    expect([r.s.isPaused, r.s.pausedBy]).toEqual([true, 1])
  })

  it('a seat is kept while its controller is dark, and in the next run it is theirs once they are back', () => {
    const r = table()
    for (const i of [0, 1, 2]) r.join(i)
    expect(r.s.beside).toEqual([1, 2])
    const bram = r.pads[1]
    r.pads[1] = null
    for (let i = 0; i < 200; i++) r.s.tick()
    expect(r.s.beside).toEqual([1, 2])
    r.s.restart()
    r.s.tick()
    expect(r.s.beside).toEqual([2])
    r.pads[1] = bram
    r.press(1, true)
    r.s.tick()
    r.press(1, false)
    r.s.tick()
    expect([...r.s.beside].sort()).toEqual([1, 2])
  })
})

describe('a run picked up again after the page was closed', () => {
  it('whoever comes back to the second controller gets their own body, and not another one', () => {
    const before = table()
    before.join(0)
    before.join(1)
    const theirs = before.s.world.entities.find((e) => e.playerCtl?.playerId === 1)!
    theirs.playerCtl!.cash = 77
    const saved = deserializeWorld(serializeWorld(before.s.world))

    const { s, join, slots } = table()
    s.resume(saved)
    s.tick()
    expect(slots()).toEqual([0])
    join(0)
    expect(slots()).toEqual([0])
    join(1)
    expect(slots()).toEqual([0, 1])
    expect(s.world.entities.find((e) => e.playerCtl?.playerId === 1)!.playerCtl!.cash).toBe(77)
  })

  /** Four sat down; those in `gone` were out for good when the page was closed. Each has
   * as much scrip as the place they sat in, to know them by. */
  const left = (...gone: number[]) => {
    const { s, join } = table()
    for (const i of [0, 1, 2, 3]) join(i)
    for (const e of s.world.entities.filter((o) => o.playerCtl)) {
      e.playerCtl!.cash = e.playerCtl!.playerId + 1
      if (gone.includes(e.playerCtl!.playerId)) e.dead = true
    }
    s.tick()
    return deserializeWorld(serializeWorld(s.world))
  }
  const crew = (s: HostSession): number[][] =>
    [...s.world.entities, ...(s.world.aside ?? [])].filter((e) => e.playerCtl).map((e) => [e.playerCtl!.playerId, e.playerCtl!.cash!]).sort(([a], [b]) => a - b)
  const WAYS = [[1, 0], [0, 1], [-1, 0], [0, -1]]
  /** Who walks the most while `go` points every way there is: a wall may stand in some. */
  const walker = (s: HostSession, go: (x: number, y: number) => void): number => {
    const all = s.world.entities.filter((e) => e.playerCtl)
    const far = all.map(() => 0)
    for (const [x, y] of WAYS) {
      go(x, y)
      for (let k = 0; k < 12; k++) {
        const from = all.map((e) => ({ ...e.pos }))
        s.tick()
        all.forEach((e, i) => (far[i] += Math.hypot(e.pos.x - from[i].x, e.pos.y - from[i].y)))
      }
    }
    go(0, 0)
    expect(Math.max(...far)).toBeGreaterThan(1)
    return all[far.indexOf(Math.max(...far))].playerCtl!.cash!
  }
  /** Whose body, by its scrip, the controller in place `i` steers. */
  const steers = ({ s, axes }: ReturnType<typeof table>, i: number): number => walker(s, (x, y) => ([axes(i)[0], axes(i)[1]] = [x, y]))

  it('only player two is left in it: whoever opens it alone is player two', () => {
    const t = table()
    t.s.resume(left(0, 2, 3))
    expect(crew(t.s)).toEqual([[0, 2]])
    expect(t.s.self.playerCtl!.cash).toBe(2)
    expect(t.s.renderView().self).toBe(t.s.self)
    t.s.tick()
    t.join(0)
    expect(crew(t.s)).toEqual([[0, 2]])
    expect(steers(t, 0)).toBe(2)
  })

  it('and on the keys, with no controller at all', () => {
    const keys = emptyInput()
    const s = new HostSession(7, { sample: () => ({ ...keys }) }, createGamepadCoop(() => []), 'normal')
    s.resume(left(0, 1, 2))
    expect(walker(s, (x, y) => Object.assign(keys, { moveX: x, moveY: y }))).toBe(4)
    expect(s.self.playerCtl!.cash).toBe(4)
  })

  it.each([
    ['one and two gone', [0, 1], [[0, 3], [1, 4]]],
    ['two gone', [1], [[0, 1], [1, 3], [2, 4]]],
    ['two and three gone', [1, 2], [[0, 1], [1, 4]]],
    ['one and three gone', [0, 2], [[0, 2], [1, 4]]],
    ['nobody gone', [], [[0, 1], [1, 2], [2, 3], [3, 4]]],
  ])('%s: the rest move up, in the order they sat in', (_, gone, now) => {
    const t = table()
    t.s.resume(left(...gone))
    expect(crew(t.s)).toEqual(now)
    expect(t.s.self.playerCtl!.playerId).toBe(0)
  })

  it('two left, two controllers: one each, and nobody new', () => {
    const t = table()
    t.s.resume(left(0, 2))
    t.s.tick()
    t.join(0)
    t.join(1)
    expect(crew(t.s)).toEqual([[0, 2], [1, 4]])
    expect([steers(t, 0), steers(t, 1)]).toEqual([2, 4])
  })

  it('nothing else in the save is touched, and with nobody gone nothing at all', () => {
    const everybody = left()
    const s = table().s
    const as = JSON.stringify(serializeWorld(everybody))
    s.resume(everybody)
    // Two, three and four are out of it, whole, and in the same places in the list.
    const { aside, ...is0 } = serializeWorld(s.world)
    const was0 = JSON.parse(as) as typeof is0
    const isMate = (e: Record<string, unknown>): boolean => ((e.playerCtl as { playerId: number } | undefined)?.playerId ?? 0) > 0
    expect(aside).toEqual(was0.entities.filter(isMate))
    expect(JSON.stringify(is0)).toBe(JSON.stringify({ ...was0, entities: was0.entities.filter((e) => !isMate(e)) }))

    const one = left(0, 2, 3)
    const was = serializeWorld(one)
    s.resume(one)
    const is = serializeWorld(s.world)
    const seatless = (w: typeof was) => JSON.stringify(w, (k, v: unknown) => (k === 'playerId' ? undefined : v))
    expect(seatless(is)).toBe(seatless(was))
    expect(JSON.stringify(is)).not.toBe(JSON.stringify(was))
  })

  it('"Run it back" after it is the same station, on a page that had another in mind', () => {
    const before = new HostSession(1111, { sample: () => emptyInput() })
    const station = levelChecksum(before.world.level)
    before.tick()
    const s = new HostSession(2222, { sample: () => emptyInput() })
    s.resume(deserializeWorld(serializeWorld(before.world)))
    expect(s.currentSeed).toBe(1111)
    s.restart()
    expect([s.world.seed, levelChecksum(s.world.level)]).toEqual([1111, station])
    s.restart(3333)
    expect(s.currentSeed).toBe(3333)
  })

  it('a save with nobody left in it still has a picture to show', () => {
    const { s } = table()
    const me = s.self
    s.resume(left(0, 1, 2, 3))
    expect(crew(s)).toEqual([])
    expect(s.renderView().self).toBe(me)
  })

  it('the seats are counted, not the order the save lists them in', () => {
    const world = left(0)
    world.entities.reverse()
    const { s } = table()
    s.resume(world)
    expect(crew(s)).toEqual([[0, 2], [1, 3], [2, 4]])
    expect(s.self.playerCtl!.cash).toBe(2)
  })
})

describe('one of them died for good, and the lift goes down', () => {
  const takeExit = (s: HostSession): void => {
    const { exit } = s.world.level
    s.world.mission.exitUnlocked = true
    s.world.entities.find((e) => e.playerCtl && !e.dead)!.pos = { x: exit.x + 0.5, y: exit.y + 0.5 }
    s.tick()
  }
  const bury = (s: HostSession, slot: number): void => {
    s.world.entities.find((e) => e.playerCtl?.playerId === slot)!.dead = true
    s.tick()
  }
  const purses = (s: HostSession): (number | undefined)[][] =>
    s.world.entities.flatMap((e) => (e.playerCtl ? [[e.playerCtl.playerId, e.playerCtl.cash]] : [])).sort(([a], [b]) => a! - b!)
  const two = () => {
    const t = table()
    t.join(0)
    t.join(1)
    for (const e of t.s.world.entities) if (e.playerCtl) e.playerCtl.cash = 50 + e.playerCtl.playerId
    return t
  }

  it.each([0, 1])('player %i: back beside the other, in the hands that held them before', (slot) => {
    const t = two()
    bury(t.s, slot)
    expect([t.slots(), t.s.renderView().out]).toEqual([[1 - slot], [slot]])
    expect(!!t.s.self.dead).toBe(slot === 0)
    takeExit(t.s)
    expect([t.s.world.floor, t.s.renderView().out]).toEqual([2, []])
    expect(purses(t.s)).toEqual(slot === 0 ? [[0, 0], [1, 51]] : [[0, 50], [1, 0]])
    expect(t.s.world.entities).toContain(t.s.self)
    expect(t.s.renderView().self!.dead).toBeFalsy()
    // The cards first. Then whoever pushes walks, and nobody else does.
    for (const e of t.s.world.entities) if (e.playerCtl) delete e.playerCtl.draft
    const body = t.s.world.entities.find((e) => e.playerCtl?.playerId === slot)!
    const { x, y } = body.pos
    let far = 0
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ;[t.axes(slot)[0], t.axes(slot)[1]] = [dx, dy]
      for (let i = 0; i < 10; i++) t.s.tick()
      far = Math.max(far, Math.hypot(body.pos.x - x, body.pos.y - y))
    }
    expect(far).toBeGreaterThan(0.5)
  })

  it.each([0, 1])('player %i, and the page was closed in between: they wait for the lift as they did', (slot) => {
    const before = two()
    bury(before.s, slot)
    const t = table()
    t.s.resume(deserializeWorld(serializeWorld(before.s.world)))
    // Whoever is left has the first seat now, and the one who is out the second.
    expect([t.slots(), t.s.renderView().out]).toEqual([[0], [1]])
    t.join(0)
    t.join(1)
    for (let i = 0; i < 20; i++) t.s.tick()
    expect(t.slots(), 'opening the page again is no way round it').toEqual([0])
    takeExit(t.s)
    expect(purses(t.s)).toEqual([[0, 51 - slot], [1, 0]])
  })

  it('and "Run it back" owes nobody anything', () => {
    const t = two()
    bury(t.s, 1)
    t.s.restart()
    t.s.tick()
    expect([t.slots(), t.s.renderView().out]).toEqual([[0, 1], []])
  })
})
