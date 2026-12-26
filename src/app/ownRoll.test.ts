// She was always half a beat ahead of the order. Half a beat is what kept her.

import { describe, expect, it } from 'vitest'
import { makeEntity } from '../game/entity'
import { ROLL_COOLDOWN, ROLL_TICKS } from '../game/systems/roll'
import { emptyInput, type InputCmd } from '../game/types'
import { createOwnRoll } from './ownRoll'

const cmd = (seq: number, o: Partial<InputCmd> = {}): InputCmd => ({ ...emptyInput(), aimX: 0, aimY: 0, seq, ...o })
const begun = (seq = 100) => {
  const own = createOwnRoll()
  own.step(cmd(seq, { moveX: 1 }), 'roll', 0)
  return own
}

describe("a friend's own roll, guessed", () => {
  it('starts on the press and lasts as long as the sim says, whatever the stick does', () => {
    const own = createOwnRoll()
    expect(own.step(cmd(1, { moveX: 1 }), undefined, 0)).toBeUndefined()
    expect(own.step(cmd(2, { moveX: 3, moveY: -4 }), 'roll', 0)).toEqual({ x: 0.6, y: -0.8 })
    for (let seq = 3; seq < 2 + ROLL_TICKS; seq++) expect(own.step(cmd(seq, { moveX: -1 }), 'roll', 0)).toEqual({ x: 0.6, y: -0.8 })
    expect(own.step(cmd(2 + ROLL_TICKS, { moveX: -1 }), undefined, 0)).toBeUndefined()
  })

  it('goes where the stick points, or else the aim, or else the nose', () => {
    const way = (o: Partial<InputCmd>) => {
      const { x, y } = createOwnRoll().step(cmd(1, o), 'roll', Math.PI / 2)!
      return [x, y].map((v) => Math.round(v * 1e6) / 1e6 + 0)
    }
    expect(way({ moveX: 0.2, aimX: 0, aimY: -1 })).toEqual([1, 0])
    expect(way({ aimX: 0, aimY: -0.5 })).toEqual([0, -1])
    expect(way({})).toEqual([0, 1])
  })

  it('does not chain, and is ready again on the tick the sim is', () => {
    const again = (after: number) => begun().step(cmd(100 + after, { moveY: 1 }), 'roll', 0)
    expect(again(ROLL_TICKS)).toBeUndefined()
    expect(again(ROLL_TICKS + ROLL_COOLDOWN - 1)).toBeUndefined()
    expect(again(ROLL_TICKS + ROLL_COOLDOWN)).toEqual({ x: 0, y: 1 })
  })
})

describe('the word of the host on it', () => {
  it('leaves it whole until the host has heard the press', () => {
    const own = begun()
    own.told(98, false)
    expect(own.at(100)).toEqual({ x: 1, y: 0 })
    expect(own.step(cmd(101), undefined, 0)).toEqual({ x: 1, y: 0 })
  })

  it('takes a no for a no, and lets you try again at once', () => {
    const own = begun()
    own.told(100, false)
    expect(own.at(101)).toBeUndefined()
    expect(own.step(cmd(101, { moveX: 1 }), undefined, 0)).toBeUndefined()
    expect(own.step(cmd(102, { moveY: -1 }), 'roll', 0)).toEqual({ x: 0, y: -1 })
  })

  it('does not take the end of a roll for a no', () => {
    const own = begun()
    own.told(102, true)
    expect(own.at(104)).toEqual({ x: 1, y: 0 })
    own.told(105, false) // our letters were lost; it rolled on without them
    expect(own.at(106)).toBeUndefined()
    expect(own.step(cmd(113, { moveX: 1 }), 'roll', 0), 'still catching breath').toBeUndefined()
  })

  it('does not take a no for the last roll for a no to this one', () => {
    const own = begun()
    own.told(102, true)
    own.told(115, false)
    own.step(cmd(140, { moveX: 1 }), 'roll', 0)
    own.told(141, false)
    expect(own.step(cmd(142, { moveY: 1 }), 'roll', 0)).toEqual({ x: 0, y: 1 })
  })

  it('about the last roll leaves the one after it alone, however slow the post', () => {
    const own = begun()
    own.step(cmd(136, { moveY: 1 }), 'roll', 0)
    for (const [acked, rolling] of [[104, true], [109, true], [114, false]] as const) {
      own.told(acked, rolling)
      expect(own.at(140), `having heard ${acked}`).toEqual({ x: 0, y: 1 })
      expect(own.at(111), `having heard ${acked}`).toEqual(rolling ? { x: 1, y: 0 } : undefined)
    }
  })
})

describe('a backflip, off the throw button', () => {
  it('leaves the legs their tick, and is over when a roll would be', () => {
    const own = createOwnRoll()
    expect(own.step(cmd(50, { moveX: 1 }), 'flip', 0)).toBeUndefined()
    for (let seq = 51; seq < 50 + ROLL_TICKS; seq++) expect(own.step(cmd(seq), undefined, 0)).toEqual({ x: 1, y: 0 })
    expect(own.step(cmd(50 + ROLL_TICKS), undefined, 0)).toBeUndefined()
    expect(own.step(cmd(50 + ROLL_TICKS + ROLL_COOLDOWN - 1), 'flip', 0)).toBeUndefined()
    own.step(cmd(50 + ROLL_TICKS + ROLL_COOLDOWN, { moveY: 1 }), 'flip', 0)
    expect(own.at(51 + ROLL_TICKS + ROLL_COOLDOWN)).toEqual({ x: 0, y: 1 })
  })

  it('that only the host can be sure of waits for its word, and then was there all along', () => {
    const own = createOwnRoll()
    own.step(cmd(50, { moveX: 1 }), 'flip?', 0)
    own.step(cmd(51, { moveY: 1 }), undefined, 0)
    expect(own.at(52)).toBeUndefined()
    own.told(49, false) // it has not heard yet
    own.told(53, true)
    expect(own.at(50)).toBeUndefined()
    expect(own.at(54)).toEqual({ x: 1, y: 0 })
    expect(own.step(cmd(70, { moveY: 1 }), 'roll', 0), 'and it has to be slept off like any other').toBeUndefined()
  })

  it('that was a no is not dug up for a later roll', () => {
    const own = createOwnRoll()
    own.step(cmd(50, { moveX: 1 }), 'flip?', 0)
    own.told(52, false)
    own.step(cmd(55, { moveY: 1 }), 'flip?', 0)
    own.told(56, true)
    expect(own.at(57)).toEqual({ x: 0, y: 1 })
    expect(own.at(66)).toEqual({ x: 0, y: 1 })
  })

  it('takes back the roll we thought we had after it', () => {
    const own = createOwnRoll()
    own.step(cmd(50, { moveX: 1 }), 'flip?', 0)
    own.step(cmd(54, { moveY: 1 }), 'roll', 0) // the host was already upside down
    expect(own.at(55)).toEqual({ x: 0, y: 1 })
    own.told(52, true)
    expect(own.at(55)).toEqual({ x: 1, y: 0 })
    expect(own.at(50 + ROLL_TICKS)).toBeUndefined()
  })

  it('is not what has us rolling long after, when nothing was heard in between', () => {
    const own = createOwnRoll()
    own.step(cmd(50, { moveX: 1 }), 'flip?', 0)
    own.told(50 + ROLL_TICKS, true)
    expect(own.at(51 + ROLL_TICKS)).toBeUndefined()
    expect(own.step(cmd(65, { moveY: 1 }), 'roll', 0)).toEqual({ x: 0, y: 1 })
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
