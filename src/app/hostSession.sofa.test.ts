// "Run it back?" "Run it back." And then only one of them landed.
//
// The other tests of a new run hand the session a list of who joins and when. These use
// the real controllers (input/gamepadCoop.ts), which say it once, the first time.

import { describe, expect, it } from 'vitest'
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

describe('a run picked up again after the page was closed', () => {
  it('whoever comes back to the second controller gets their own body, and not another one', () => {
    const before = table()
    before.join(0)
    before.join(1)
    const theirs = before.s.world.entities.find((e) => e.playerCtl?.playerId === 1)!
    theirs.playerCtl!.cash = 77
    const saved = deserializeWorld(serializeWorld(before.s.world))

    const { s, join, slots } = table()
    s.world = saved
    s.self = saved.entities.find((e) => e.playerCtl)!
    s.tick()
    expect(slots()).toEqual([0, 1])
    join(0)
    join(1)
    expect(slots()).toEqual([0, 1])
    expect(s.world.entities.find((e) => e.playerCtl?.playerId === 1)!.playerCtl!.cash).toBe(77)
  })
})
