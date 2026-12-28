// The tape in the corner of the bridge has never been stopped. Nobody listens to it
// until something has happened, and then it had better begin in the right place.

import { describe, expect, it } from 'vitest'
import { firstDifference, replayRewindChecked } from '../debug/stateLink'
import { spawnNpc } from '../game/populate'
import { serializeWorld } from '../game/serialize'
import { spawnProjectile } from '../game/systems/combat'
import { emptyInput, type InputCmd } from '../game/types'
import { tickWorld } from '../game/world'
import { HostSession } from './hostSession'
import { develop } from './lastSeconds'
import { createTape, type Tape } from './tape'

const table = (seed = 7) => {
  let t = 0
  const hands = { still: false }
  const s = new HostSession(seed, { sample: (): InputCmd => hands.still ? emptyInput() : ({ ...emptyInput(), moveX: Math.sin(t / 9), moveY: Math.cos(t / 7), attack: t % 40 < 20, aimX: 1 }) }, undefined, 'normal', false)
  const tape = createTape(s)
  const play = (n: number): void => {
    for (let i = 0; i < n; i++) {
      t++
      s.tick()
      tape.afterTick()
    }
  }
  return { s, tape, play, hands }
}
/** Does the tape lead up to this very moment? */
const wrong = (s: HostSession, tape: Tape): unknown => {
  const { world, divergedAtTick } = replayRewindChecked(tape.ring.rewind())
  return divergedAtTick ?? firstDifference(serializeWorld(s.world), serializeWorld(world))
}
/** A round that is long on its way, and nobody to help you up. */
const doom = (s: HostSession, tiles: number): void => {
  s.world.revivesLeft = 0
  const me = s.world.entities.find((e) => e.playerCtl)!
  for (const e of s.world.entities) if (e.ai) e.dead = true
  const far = spawnNpc(s.world, 'warden', me.pos.x + 1, me.pos.y)
  far.ai = undefined
  far.facing = Math.PI
  spawnProjectile(s.world, far, 400, 1 / 30, 60)
  Object.assign(s.world.entities.at(-1)!, { pos: { x: me.pos.x + tiles, y: me.pos.y } })
}

describe('the tape', () => {
  it('leads up to now, at every tick of a run', () => {
    const { s, tape, play } = table()
    for (let i = 0; i < 100; i++) {
      play(1)
      expect(wrong(s, tape)).toBeNull()
    }
  })

  // On the first second of a new run a link had one tick twice, and went up as a still.
  it.each([1, 2, 5, 29, 30, 31, 61])('and %i ticks into the next run, which began between two pictures', (n) => {
    const { s, tape, play } = table()
    play(100)
    s.restart(9)
    play(n)
    expect(s.world.tick).toBe(n)
    expect(wrong(s, tape)).toBeNull()
  })

  it('and right after somebody has begun it, before a single tick', () => {
    const { s, tape, play } = table()
    play(50)
    s.restart(9)
    expect(tape.ring.rewind()).toMatchObject({ world: { tick: 0, seed: 9 }, frames: [] })
    play(40)
    expect(wrong(s, tape)).toBeNull()
  })

  it('a tick that a link plays by itself is on it as well', () => {
    const { s, tape } = table()
    for (let i = 0; i < 70; i++) {
      const inputs = new Map([[0, { ...emptyInput(), moveX: Math.sin(i) }]])
      tickWorld(s.world, inputs)
      tape.afterTick(inputs)
    }
    expect(tape.ring.rewind().frames.length).toBeGreaterThan(29)
    expect(wrong(s, tape)).toBeNull()
  })

  it('a pause is not', () => {
    const { s, tape, play } = table()
    play(45)
    const { frames } = tape.ring.rewind()
    for (let i = 0; i < 20; i++) tape.afterTick()
    expect(tape.ring.rewind().frames).toEqual(frames)
    play(3)
    expect(wrong(s, tape)).toBeNull()
  })
})

describe('the end of a run on it', () => {
  it('is there from the tick on which it ends, stays as it was, and goes with the run', () => {
    const { s, tape, play, hands } = table()
    hands.still = true
    play(20)
    doom(s, 0.95)
    for (let i = 0; i < 2000 && !s.world.gameOver; i++) {
      expect(tape.film).toBeUndefined()
      play(1)
    }
    const { film } = tape
    expect(film!.end.tick).toBe(film!.run.frames.at(-1)!.tick)
    expect(film!.end.events.map((e) => e.type)).toContain('runOver')
    const was = JSON.stringify(film)
    play(200)
    expect(tape.film).toBe(film)
    expect(JSON.stringify(film)).toBe(was)
    s.restart(9)
    play(1)
    expect(tape.film).toBeUndefined()
  })

  it('comes out, for a run that is the second one of the evening', () => {
    const { s, tape, play, hands } = table()
    play(100)
    s.restart(9)
    hands.still = true
    play(5)
    doom(s, 0.95)
    for (let i = 0; i < 2000 && !s.world.gameOver; i++) play(1)
    expect(tape.film!.run.world.tick).toBeGreaterThan(5)
    const bath = develop(tape.film!)
    let out
    while (out === undefined) out = bath()
    expect(out).toMatchObject({ blow: { by: 'warden', hp: 120 } })
  })

  it('a run that is over before the page has it has none', () => {
    const { s, play } = table()
    play(5)
    s.world.gameOver = true
    const late = createTape(s)
    for (let i = 0; i < 100; i++) {
      s.tick()
      late.afterTick()
    }
    expect(late.film).toBeUndefined()
  })

  it('knows how many of you there were, and forgets it with the run', () => {
    const { s, tape, play } = table()
    const fall = (): number | undefined => {
      play(70)
      doom(s, 0.95)
      for (let i = 0; i < 2000 && !s.world.gameOver; i++) play(1)
      return tape.film?.crew
    }
    play(5)
    // Somebody on the third controller, for a moment, long before the end.
    const hands = new Map([[0, emptyInput()], [2, emptyInput()]])
    s.onTickInputs!(hands)
    tickWorld(s.world, hands)
    tape.afterTick()
    expect(fall()).toBe(2)
    s.restart(9)
    expect(fall()).toBe(1)
  })
})
