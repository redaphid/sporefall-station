// There are three cards to read and, across the deck, something green that has
// learned to count to forty. It used to begin at the sound of boots on the stairs.
// Now it waits for the last card to be put down. It has never been thanked for it.
import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { DRAFT_TICKS } from '../game/systems/draft'
import { nextFloor } from '../game/systems/missions'
import { expectWorldEqual, runTicks } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import type { World } from '../game/world'
import { coopRig } from './earshotTestkit'
import { HostSession } from './hostSession'
import { bloomView } from './missionText'

const FORTY = 40 * 30

/** The floor above a Spore Node's, with `crew` players on the exit's doorstep:
 * the next tick takes the real stairs and deals the real cards. */
const onTheStairs = (crew = 1): World => {
  for (let seed = 1; seed < 60; seed++) {
    const { world: w } = new HostSession(seed, { sample: emptyInput })
    while (w.floor < 5) nextFloor(w)
    const ahead = deserializeWorld(serializeWorld(w))
    nextFloor(ahead)
    if (ahead.mission.template !== 'contain') continue
    for (let id = 1; id < crew; id++) spawnPlayer(w, id, w.level.spawn.x, w.level.spawn.y)
    w.mission.exitUnlocked = true
    const p = player(w, 0)
    p.pos = { x: w.level.exit.x + 0.5, y: w.level.exit.y + 0.5 }
    p.prevPos = { ...p.pos }
    return deserializeWorld(serializeWorld(w))
  }
  throw new Error('no such floor')
}
const player = (w: World, id: number): Entity => w.entities.find((e) => e.playerCtl?.playerId === id)!
const step = (w: World, cmds: Record<number, Partial<InputCmd>> = {}): World =>
  runTicks(w, new Map(Object.entries(cmds).map(([id, c]) => [Number(id), c])), 1)
/** Downstairs, cards up, everybody who lives there asleep. */
const arrived = (crew = 1): World => {
  const w = step(onTheStairs(crew))
  expect(w.floor).toBe(6)
  expect(w.mission.template).toBe('contain')
  for (const e of w.entities) if (e.ai) e.ai.dormant = true
  return w
}
const clock = (w: World) => bloomView(w.mission, w.tick)?.secondsLeft
/** Ticks from here until it blooms. */
const toBloom = (w: World): number => {
  for (let n = 1; n <= 4000; n++) {
    step(w)
    if (w.events.some((e) => e.type === 'bloom')) return n
  }
  return Infinity
}

describe('the node waits for the cards', () => {
  it('stands at forty for as long as the cards are up, and gives the whole forty after', () => {
    for (const reading of [1, 90, 450]) {
      const w = arrived()
      for (let i = 0; i < reading; i++) {
        step(w)
        expect(clock(w), `tick ${i}`).toBe(40)
      }
      step(w, { 0: { draftPick: 1 } })
      expect(player(w, 0).playerCtl!.draft).toBeUndefined()
      const n = toBloom(w)
      expect(n, `read for ${reading}`).toBeGreaterThanOrEqual(FORTY - 1)
      expect(n).toBeLessThanOrEqual(FORTY)
    }
  })

  it('does not wait for somebody who never looks up: the hand closes itself, and then it counts', () => {
    const w = arrived()
    expect(toBloom(w)).toBeLessThanOrEqual(DRAFT_TICKS + FORTY + 1)
    expect(player(w, 0).playerCtl!.draft).toBeUndefined()
  })

  it('waits for the slowest reader of three, and not a moment for the dead one', () => {
    const w = arrived(3)
    for (let i = 0; i < 60; i++) step(w)
    step(w, { 0: { draftPick: 0 } })
    for (let i = 0; i < 60; i++) step(w)
    expect(clock(w), 'two still read').toBe(40)
    step(w, { 1: { draftPick: 0 } })
    for (let i = 0; i < 60; i++) step(w)
    expect(clock(w), 'one still reads').toBe(40)
    player(w, 2).dead = true
    for (let i = 0; i < 60; i++) step(w)
    expect(clock(w)).toBe(38)
  })

  it('counts at once where there is nothing to read', () => {
    const w = arrived()
    delete player(w, 0).playerCtl!.draft
    expect(toBloom(w)).toBe(FORTY)
  })

  it('keeps what an older save had left on it, and is the same floor after a save halfway through a card', () => {
    const w = arrived()
    w.mission.bloomTick = w.tick + 300
    for (let i = 0; i < 100; i++) step(w)
    const again = deserializeWorld(serializeWorld(w))
    for (const x of [w, again]) {
      expect(clock(x)).toBe(10)
      step(x, { 0: { draftPick: 0 } })
      expect(toBloom(x)).toBeLessThanOrEqual(300)
    }
    expectWorldEqual(w, again)
  })

  it('does not count again for a node that has bloomed, nor on a floor without one', () => {
    const w = arrived()
    const at = w.mission.bloomTick
    w.mission.bloomed = true
    step(w)
    expect(w.mission.bloomTick).toBe(at)
    delete w.mission.bloomTick
    delete w.mission.bloomed
    step(w)
    expect('bloomTick' in w.mission).toBe(false)
  })
})

describe('a friend`s phone', () => {
  it('stands still with the host`s while either of them reads, and then counts with it', async () => {
    const rig = await coopRig()
    const { world: w } = rig.hostSession
    Object.assign(w.mission, { template: 'contain', complete: false, bloomTick: w.tick + 300, targetEntityId: rig.hostSession.self!.id })
    for (const e of w.entities) {
      if (e.ai) e.ai.dormant = true
      if (e.playerCtl) e.playerCtl.draft = { offer: ['ricochet', 'swift', 'choke'], cursor: 0, until: w.tick + 200, held: 7 }
    }
    const seen = async () => {
      await rig.play({ frames: 60 })
      return [rig.hostSession, rig.guestSession].map((s) => s.peekView().bloom?.secondsLeft)
    }
    // The host has chosen. The friend is still turning theirs over.
    delete rig.hostSession.self!.playerCtl!.draft
    for (let i = 0; i < 4; i++) expect(await seen()).toEqual([10, 10])
    for (const e of w.entities) delete e.playerCtl?.draft
    const after = [await seen(), await seen(), await seen()]
    expect(after.map(([ours]) => ours)).toEqual([9, 8, 7])
    for (const [ours, theirs] of after) expect(Math.abs(ours! - theirs!)).toBeLessThanOrEqual(1)
  })
})
