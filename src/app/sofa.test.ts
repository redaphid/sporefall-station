// Odile has the good controller, Bram the one that drifts, Cleo sits on the armrest.
// Whoever of them is still up has the television.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { kill } from '../game/systems/combat'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { World } from '../game/world'
import { forWhom, perSeat, seatsHere, standInFor } from './sofa'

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

describe('who sits here', () => {
  const view = (n: number, slots?: number[]) => {
    const { w, people } = sofa(n)
    return { w, people, view: { entities: w.entities, self: people[0] as Entity | undefined, ...(slots && { sofa: slots }) } }
  }

  it('the one the screen follows first, then the others by slot, and nobody from another phone', () => {
    const { people, view: v } = view(4, [3, 1])
    expect(seatsHere(v)).toEqual([people[0], people[1], people[3]])
    expect(seatsHere({ ...v, self: people[3], sofa: [1, 0] })).toEqual([people[3], people[0], people[1]])
    expect(seatsHere({ ...v, entities: [...v.entities].reverse() }), 'in whatever order they came in').toEqual([people[0], people[1], people[3]])
    expect(seatsHere({ ...v, self: people[1] }), 'a list with your own slot in it').toEqual([people[1], people[3]])
  })

  it('alone it is one, before the first picture it is none, and a slot with no body is nobody yet', () => {
    const { people, view: v } = view(2)
    expect(seatsHere(v)).toEqual([people[0]])
    expect(seatsHere({ ...v, self: undefined })).toEqual([])
    expect(seatsHere({ ...v, sofa: [7] })).toEqual([people[0]])
  })

  it('each seat keeps its own thing while somebody sits in it, and a new one starts clean', () => {
    const { people, view: v } = view(3, [1, 2])
    let made = 0
    const seats = perSeat(() => ({ n: ++made }))
    const first = seats(v)
    expect(first.map(([e]) => e)).toEqual(people)
    expect(seats(v).map(([, t]) => t)).toEqual(first.map(([, t]) => t))
    const without = seats({ ...v, sofa: [2] })
    expect(without.map(([, t]) => t)).toEqual([first[0][1], first[2][1]])
    const back = seats(v)
    expect([back[0][1], back[2][1]]).toEqual([first[0][1], first[2][1]])
    expect(back[1][1]).not.toBe(first[1][1])
  })

  it('the first seat is the screen’s own, and is there with nobody in it', () => {
    const { people, view: v } = view(1)
    const seats = perSeat(() => ({}))
    const [[nobody, thing]] = seats({ ...v, self: undefined })
    expect(nobody).toBeUndefined()
    expect(seats(v)).toEqual([[people[0], thing]])
    expect(seats(v)[0][1]).toBe(thing)
  })

  it('a line says whose it is only where somebody else could take it for theirs', () => {
    const { people, view: v } = view(2, [1])
    expect(forWhom(v, people[1], 'Sealed.')).toBe('P2 · Sealed.')
    expect(forWhom(v, people[0], 'Sealed.')).toBe('P1 · Sealed.')
    expect(forWhom({ ...v, sofa: undefined }, people[0], 'Sealed.')).toBe('Sealed.')
    expect(forWhom({ ...v, sofa: [] }, people[0], 'Sealed.')).toBe('Sealed.')
  })
})
