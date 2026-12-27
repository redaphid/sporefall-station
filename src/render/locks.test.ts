// Bram has the lockpicks this week. Odile stands beside him and says how it is going.

import { describe, expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { InputCmd } from '../game/types'
import { addEntity, type World } from '../game/world'
import type { UseSign } from '../ui/useSigns'
import { createLocks } from './locks'
import { SLOT_COLORS } from './playerIdentity'

const lock = (w: World, tx: number, ty: number, lockLevel = 2): Entity => {
  const e = makeEntity('door', 'door', tx + 0.5, ty + 0.5, 0.5)
  e.door = { open: false, locked: true, lockLevel }
  e.interact = { verb: 'open', range: 1.3 }
  return addEntity(w, e)
}
const evening = (stands: [number, number][], ...at: [number, number, number?][]) => {
  const w = worldFromRows(walledRoom(24, 12), { floor: 3, hostile: false })
  const doors = at.map(([x, y, level]) => lock(w, x, y, level))
  const people = stands.map(([x, y], slot) => spawnPlayer(w, slot, x, y))
  const locks = createLocks()
  const view = (self: Entity | undefined = people[0], sofa = people.slice(1).map((_, i) => i + 1)): RenderView => ({
    entities: w.entities,
    events: w.events,
    tick: w.tick,
    runEpoch: 1,
    level: w.level,
    floor: w.floor,
    missionText: '',
    missionComplete: false,
    gameOver: w.gameOver,
    self,
    ...(sofa.length && { sofa }),
  })
  const play = (ticks: number, inputs: Record<number, Partial<InputCmd>> = {}) => {
    let now = locks.update(view(), (slot) => ['E', 'B'][slot])
    for (let t = 0; t < ticks; t++) {
      runTicks(w, new Map(Object.entries(inputs).map(([slot, cmd]) => [Number(slot), cmd])), 1)
      now = locks.update(view(), (slot) => ['E', 'B'][slot])
    }
    return now
  }
  return { w, doors, people, view, play }
}
const said = (s: UseSign): string => `${s.readers.map((r) => `P${r + 1}`).join('+')} ${[...s.keys, s.text].join(' ')}`

describe('player two at a lock', () => {
  it('is told how long it takes and which button, at the door, in their colour', () => {
    const { doors, people, play } = evening([[15.5, 8.5], [5.5, 5.6]], [5, 4], [15, 4, 3])
    const { signs, rings, told } = play(1)
    expect(signs.map(said)).toEqual(['P2 B Pick lock · 3.5s'])
    expect(signs[0]).toMatchObject({ id: doors[0].id, x: 5.5, y: 4.5, color: SLOT_COLORS[1], stand: [people[1].pos], alpha: 1, below: false })
    expect([rings, [...told]]).toEqual([[], [1]])
  })

  it('works it: the ring is at that door and fills as the pick really goes, and the door opens when it is full', () => {
    const { doors, people, play } = evening([[15.5, 8.5], [5.5, 5.6]], [5, 4])
    let now = play(1, { 1: { interact: true } })
    expect(now.signs.map(said)).toEqual(['P2 Picking… stand still'])
    const seen: number[] = []
    for (let t = 0; t < 200 && now.rings.length; t++) {
      const { ticksLeft, total } = people[1].playerCtl!.channel!
      expect(now.rings).toEqual([{ doorId: doors[0].id, x: 5.5, y: 4.5, progress: 1 - ticksLeft / total }])
      seen.push(now.rings[0].progress)
      now = play(1)
    }
    expect(seen).toHaveLength(105)
    expect(doors[0].door!.locked).toBe(false)
    expect([now.signs, [...now.told]]).toEqual([[], []])
  })

  it('lets go of it: one red line where there were two, one on the other; then it fades, and the offer is back', () => {
    const { people, play } = evening([[15.5, 8.5], [5.5, 5.6]], [5, 4])
    play(10, { 1: { interact: true } })
    const broke = play(3, { 1: { moveX: 1 } })
    expect(broke.signs.map(said)).toEqual(['P2 Pick broken — stand still!'])
    expect(broke.signs[0]).toMatchObject({ ink: 0xff8a7a, alpha: 1, color: SLOT_COLORS[1] })
    people[1].pos = { x: 5.5, y: 5.6 }
    const after = Array.from({ length: 70 }, () => play(1).signs)
    expect(after.every((s) => s.length === 1)).toBe(true)
    expect([...new Set(after.map((s) => said(s[0])))]).toEqual(['P2 Pick broken — stand still!', 'P2 B Pick lock · 3.5s'])
    const alphas = after.filter((s) => s[0].ink).map((s) => s[0].alpha)
    expect(alphas).toEqual([...alphas].sort((a, b) => b - a))
    expect([alphas[0], alphas.at(-1)! < 0.1]).toEqual([1, true])
  })

  it('stands behind the door and the sign hangs on their side of it', () => {
    const { play } = evening([[15.5, 8.5], [5.5, 3.4]], [5, 4])
    expect(play(1).signs[0].below).toBe(true)
  })
})

describe('two at one lock', () => {
  const both: [number, number][] = [[5.1, 5.6], [5.9, 5.6]]

  it('who could both: one sign, and a key for each', () => {
    const { signs, told } = evening(both, [5, 4]).play(1)
    expect(signs.map(said)).toEqual(['P1+P2 E B Pick lock · 3.5s'])
    expect(signs[0].color).toBeUndefined()
    expect([...told]).toEqual([0, 1])
  })

  it.each([[0, 'P1'], [1, 'P2']])('one at work, slot %i: that is the news, and the other’s offer waits', (slot, name) => {
    const { signs, rings } = evening(both, [5, 4]).play(5, { [slot]: { interact: true } })
    expect(signs.map(said)).toEqual([`${name} Picking… stand still`])
    expect(rings).toHaveLength(1)
  })

  it('both at work: one ring, as far as the quicker of them, whichever that is', () => {
    for (const first of [0, 1]) {
      const { people, play } = evening(both, [5, 4])
      play(1, { [first]: { interact: true } })
      play(20)
      const { rings, signs } = play(1, { [1 - first]: { interact: true } })
      const gone = people.map((p) => 1 - p.playerCtl!.channel!.ticksLeft / p.playerCtl!.channel!.total)
      expect(gone[first]).toBeGreaterThan(gone[1 - first])
      expect(rings.map((r) => r.progress)).toEqual([gone[first]])
      expect(signs.map(said)).toEqual(['P1+P2 Picking… stand still'])
    }
  })

  it('one gives up while the other goes on: the one who goes on is heard', () => {
    const { play } = evening(both, [5, 4])
    play(2, { 0: { interact: true }, 1: { interact: true } })
    expect(play(2, { 0: { moveX: -1 } }).signs.map(said)).toEqual(['P2 Picking… stand still'])
  })
})

it('two locks, two hands: a ring and a sign at each', () => {
  const { play } = evening([[5.5, 5.6], [15.5, 5.6]], [5, 4], [15, 4, 3])
  const { rings, signs } = play(3, { 0: { interact: true }, 1: { interact: true } })
  expect(rings.map((r) => [r.x, r.y])).toEqual([[5.5, 4.5], [15.5, 4.5]])
  expect(signs.map(said)).toEqual(['P1 Picking… stand still', 'P2 Picking… stand still'])
})

it('nobody there yet: nothing to say, to nobody', () => {
  const { view } = evening([[5.5, 5.6]], [5, 4])
  expect(createLocks().update({ ...view(), self: undefined }, () => 'E')).toEqual({ rings: [], signs: [], told: new Set() })
})
