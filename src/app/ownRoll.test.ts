// She was always half a beat ahead of the order. Half a beat is what kept her.

import { describe, expect, it } from 'vitest'
import { makeEntity } from '../game/entity'
import { ROLL_COOLDOWN, ROLL_TICKS } from '../game/systems/roll'
import { emptyInput, type InputCmd } from '../game/types'
import { createOwnRoll } from './ownRoll'

const cmd = (seq: number, o: Partial<InputCmd> = {}): InputCmd => ({ ...emptyInput(), aimX: 0, aimY: 0, seq, ...o })
const begun = (seq = 100) => {
  const own = createOwnRoll()
  own.step(cmd(seq, { moveX: 1 }), true, 0)
  return own
}

describe("a friend's own roll, guessed", () => {
  it('starts on the press and lasts as long as the sim says, whatever the stick does', () => {
    const own = createOwnRoll()
    expect(own.step(cmd(1, { moveX: 1 }), false, 0)).toBeUndefined()
    expect(own.step(cmd(2, { moveX: 3, moveY: -4 }), true, 0)).toEqual({ x: 0.6, y: -0.8 })
    for (let seq = 3; seq < 2 + ROLL_TICKS; seq++) expect(own.step(cmd(seq, { moveX: -1 }), true, 0)).toEqual({ x: 0.6, y: -0.8 })
    expect(own.step(cmd(2 + ROLL_TICKS, { moveX: -1 }), false, 0)).toBeUndefined()
  })

  it('goes where the stick points, or else the aim, or else the nose', () => {
    const way = (o: Partial<InputCmd>) => {
      const { x, y } = createOwnRoll().step(cmd(1, o), true, Math.PI / 2)!
      return [x, y].map((v) => Math.round(v * 1e6) / 1e6 + 0)
    }
    expect(way({ moveX: 0.2, aimX: 0, aimY: -1 })).toEqual([1, 0])
    expect(way({ aimX: 0, aimY: -0.5 })).toEqual([0, -1])
    expect(way({})).toEqual([0, 1])
  })

  it('does not chain, and is ready again on the tick the sim is', () => {
    const again = (after: number) => begun().step(cmd(100 + after, { moveY: 1 }), true, 0)
    expect(again(ROLL_TICKS)).toBeUndefined()
    expect(again(ROLL_TICKS + ROLL_COOLDOWN - 1)).toBeUndefined()
    expect(again(ROLL_TICKS + ROLL_COOLDOWN)).toEqual({ x: 0, y: 1 })
  })
})

describe('the word of the host on it', () => {
  it('leaves it whole until the host has heard the press', () => {
    const own = begun()
    expect(own.told(98, false)).toBe(true)
    expect(own.step(cmd(101), false, 0)).toEqual({ x: 1, y: 0 })
  })

  it('takes a no for a no, and lets you try again at once', () => {
    const own = begun()
    expect(own.told(100, false)).toBe(false)
    expect(own.step(cmd(101, { moveX: 1 }), false, 0)).toBeUndefined()
    expect(own.step(cmd(102, { moveY: -1 }), true, 0)).toEqual({ x: 0, y: -1 })
  })

  it('does not take the end of a roll for a no', () => {
    const own = begun()
    expect(own.told(102, true)).toBe(true)
    expect(own.told(105, false)).toBe(false) // our letters were lost; it rolled on without them
    expect(own.step(cmd(113, { moveX: 1 }), true, 0), 'still catching breath').toBeUndefined()
  })

  it('does not take a no for the last roll for a no to this one', () => {
    const own = begun()
    own.told(102, true)
    own.told(115, false)
    own.step(cmd(140, { moveX: 1 }), true, 0)
    own.told(141, false)
    expect(own.step(cmd(142, { moveY: 1 }), true, 0)).toEqual({ x: 0, y: 1 })
  })
})

describe('the tumble you see', () => {
  const self = () => {
    const e = makeEntity('player', 'player', 0, 0)
    e.playerCtl = { playerId: 1, abilityCooldown: 0, cash: 0, misdeedUntilTick: 0 }
    return e
  }
  const hosts = { untilTick: 999, cooldownUntilTick: 999, dirX: 0, dirY: 1 }

  it('runs once, by our own clock, through a flag from the host that comes and goes late', () => {
    const own = begun()
    const e = self()
    own.show(e, 100, 40)
    expect(e.playerCtl!.roll).toEqual({ untilTick: 40 + ROLL_TICKS, cooldownUntilTick: 40 + ROLL_TICKS + ROLL_COOLDOWN, dirX: 1, dirY: 0 })
    e.playerCtl!.roll = undefined // the host has not heard yet
    own.show(e, 105, 45)
    expect(e.playerCtl!.roll!.untilTick).toBe(40 + ROLL_TICKS)
    e.playerCtl!.roll = { ...hosts } // and now has not finished yet
    own.show(e, 100 + ROLL_TICKS, 52)
    expect(e.playerCtl!.roll).toBeUndefined()
  })

  it('leaves a roll we never guessed to the host, and a body without legs alone', () => {
    const e = self()
    e.playerCtl!.roll = { ...hosts }
    createOwnRoll().show(e, 100, 40)
    expect(e.playerCtl!.roll).toEqual(hosts)
    const warden = makeEntity('npc', 'warden', 0, 0)
    begun().show(warden, 100, 40)
    expect(warden.playerCtl).toBeUndefined()
  })
})
