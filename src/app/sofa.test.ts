// Odile has the good controller, Bram the one that drifts, Cleo sits on the armrest.
// Whoever of them is still up has the television.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { kill } from '../game/systems/combat'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { World } from '../game/world'
import { standInFor } from './sofa'

const sofa = (n = 3, revives = 5): { w: World; people: Entity[]; who: (here?: number[], self?: Entity) => number | undefined } => {
  const w = worldFromRows(walledRoom(40, 40))
  w.mode = 'normal'
  w.revivesLeft = revives
  const people = Array.from({ length: n }, (_, i) => spawnPlayer(w, i, 5 + i * 8, 5))
  const who = (here = people.map((_, i) => i), self: Entity | undefined = people[0]): number | undefined =>
    standInFor({ entities: w.entities, self, gameOver: w.gameOver }, new Set(here))?.playerCtl!.playerId
  return { w, people, who }
}

describe('whose picture it is', () => {
  it('nobody takes it from somebody on their feet', () => {
    const { w, people, who } = sofa()
    expect(who()).toBeUndefined()
    kill(w, people[1]) // a friend is down: that is an arrow and a ring, and no more
    expect(who()).toBeUndefined()
  })

  it('she falls: the first of the others has it, for as long as she lies there and not a tick more', () => {
    const { w, people, who } = sofa()
    kill(w, people[0])
    const had: (number | undefined)[] = []
    for (let t = 0; t < 900; t++) {
      had.push(who())
      runTicks(w, new Map(), 1)
    }
    expect([...new Set(had)]).toEqual([1])
    expect([people[0].playerCtl!.downed, who()]).toEqual([undefined, undefined])
  })

  it('whoever has it falls too: the next one, and with the last of them nobody', () => {
    const { w, people, who } = sofa()
    kill(w, people[0])
    kill(w, people[1])
    expect(who()).toBe(2)
    kill(w, people[2])
    expect(who()).toBeUndefined()
  })

  it('out for good, body gone from the floor: they still have it', () => {
    const { w, people, who } = sofa(2, 0)
    kill(w, people[0])
    runTicks(w, new Map(), 5)
    expect(w.entities).not.toContain(people[0])
    expect([people[0].dead, w.gameOver, who()]).toEqual([true, false, 1])
  })

  it('over is over, though somebody still stands: the host says when', () => {
    const { w, people, who } = sofa(2)
    kill(w, people[0])
    w.gameOver = true
    expect(who()).toBeUndefined()
  })

  it('the run is over: nobody has anything', () => {
    const { w, people, who } = sofa(2, 0)
    kill(w, people[0])
    kill(w, people[1])
    runTicks(w, new Map(), 5)
    expect([w.gameOver, who()]).toEqual([true, undefined])
  })

  it('friends on their own phones have their own glass', () => {
    const { w, people, who } = sofa()
    kill(w, people[0])
    expect([who([0]), who([]), who([0, 2])]).toEqual([undefined, undefined, 2])
  })

  it('goes by slot and not by who was spawned first, and leaves the list as it was', () => {
    const { w, people, who } = sofa()
    kill(w, people[0])
    w.entities.reverse()
    const order = [...w.entities]
    expect(who()).toBe(1)
    expect(w.entities).toEqual(order)
  })

  it('a creature is nobody, and neither is a glass without a player', () => {
    const { w, people } = sofa(1)
    kill(w, people[0])
    w.entities.push({ ...people[0], id: 99, playerCtl: undefined } as Entity)
    expect(standInFor({ entities: w.entities, self: people[0], gameOver: false }, new Set([0]))).toBeUndefined()
    expect(standInFor({ entities: w.entities, self: undefined, gameOver: false }, new Set([0]))).toBeUndefined()
  })
})
