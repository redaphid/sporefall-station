// Four went down to the kitchens and three came up. On the next deck the lift opened, and
// there stood Bram, rather pale, asking where everybody had been.

import { describe, expect, it } from 'vitest'
import type { Entity } from './entity'
import { keycardId } from './data/items'
import { outSlots } from './out'
import { PLAYER_HP, spawnPlayer } from './player'
import { deserializeWorld, serializeWorld } from './serialize'
import { kill } from './systems/combat'
import { DRAFT_TICKS } from './systems/draft'
import { arm, expectWorldEqual, runTicks, walledRoom, worldFromRows } from './testkit'
import { takeAway, type RunMode, type World } from './world'

const CARD = keycardId('wing2', 'cold store')

/** A bare room, its exit unlocked in the far corner, and `n` of you with things. */
const room = (n: number, { revives = 0, mode = 'normal' as RunMode } = {}) => {
  const rows = walledRoom(24, 14)
  rows[11] = `${rows[11].slice(0, 20)}E${rows[11].slice(21)}`
  const w = worldFromRows(rows, { seed: 5, mode, hostile: false })
  w.revivesLeft = revives
  const crew = Array.from({ length: n }, (_, slot) => {
    const e = spawnPlayer(w, slot, 3 + slot * 4, 4)
    arm(e, 'rivetDriver').mods = [{ id: 'explosive', stacks: 2 }]
    e.loadout!.inventory.push({ itemId: 'grenade', qty: 3 }, { itemId: CARD, qty: 1 }, { itemId: 'canister', qty: 1 })
    e.playerCtl!.cash = 40 + slot
    return e
  })
  return { w, crew }
}
const people = (w: World): Entity[] => w.entities.filter((e) => e.playerCtl).sort((a, b) => a.playerCtl!.playerId - b.playerCtl!.playerId)
const slots = (w: World): number[] => people(w).map((e) => e.playerCtl!.playerId)
const cards = (w: World): Entity[] => w.entities.filter((e) => e.pickup?.itemId === CARD)
const takeExit = (w: World, who: Entity): void => {
  who.pos = { x: w.level.exit.x + 0.5, y: w.level.exit.y + 0.5 }
  runTicks(w, new Map(), 1)
}

describe('whoever dies for good', () => {
  it('sits out the floor, and steps out on the next one with the starting gun and empty pockets', () => {
    const { w, crew: [ann, bram] } = room(2)
    kill(w, bram)
    runTicks(w, new Map(), 40)
    expect([slots(w), outSlots(w), w.gameOver]).toEqual([[0], [1], false])
    takeExit(w, ann)
    expect([w.floor, slots(w), w.satOut]).toEqual([2, [0, 1], undefined])
    const back = people(w)[1]
    expect(back.id, 'every phone still knows them by it').toBe(bram.id)
    expect(w.byId.get(bram.id)).toBe(back)
    expect(back).not.toBe(bram)
    expect(back.health).toMatchObject({ hp: PLAYER_HP, max: PLAYER_HP })
    expect(back.health!.iframes).toBeGreaterThan(0)
    expect(back.combat!.weapon).toBe('rivetDriver')
    expect(back.loadout).toEqual({ inventory: [{ itemId: 'rivetDriver', qty: 1 }], activeSlot: 0 })
    expect([back.playerCtl!.cash, back.playerCtl!.downed]).toEqual([0, undefined])
    // Ann walked, and has all that is hers but the keys of the old floor.
    expect(people(w)[0]).toBe(ann)
    expect(ann.playerCtl!.cash).toBe(40)
    expect(ann.loadout!.inventory.map((s) => s.itemId)).toEqual(['rivetDriver', 'grenade'])
    expect(ann.loadout!.inventory[0].mods).toHaveLength(1)
  })

  it('is dealt the same cards as everybody, on a gun with room for them', () => {
    const { w, crew: [ann, bram] } = room(2)
    kill(w, bram)
    runTicks(w, new Map(), 1)
    takeExit(w, ann)
    const [a, b] = people(w)
    expect(b.playerCtl!.draft!.offer).toEqual(a.playerCtl!.draft!.offer)
    runTicks(w, new Map([[1, { draftPick: 0 }]]), 1)
    expect(b.loadout!.inventory[0].mods).toEqual([{ id: a.playerCtl!.draft!.offer[0], stacks: 1 }])
    runTicks(w, new Map(), DRAFT_TICKS + 1)
    expect(a.playerCtl!.draft).toBeUndefined()
  })

  it('in the very tick somebody takes the exit is no better off for it', () => {
    const { w, crew: [ann, bram] } = room(2)
    bram.dead = true
    takeExit(w, ann)
    expect([w.floor, slots(w), w.satOut]).toEqual([2, [0, 1], undefined])
    expect(people(w)[1].playerCtl!.cash).toBe(0)
    expect(people(w)[1].loadout!.inventory).toHaveLength(1)
    expect(people(w)[1].dead).toBeFalsy()
  })

  it('is no reason for a calm down there, and has their hands back at once', () => {
    const { w, crew: [ann, bram] } = room(2)
    w.calm = {} // not that anybody dies in it, but nothing may carry it along
    kill(w, bram)
    runTicks(w, new Map(), 1)
    expect(w.calm).toEqual({})
    takeExit(w, ann)
    expect('calm' in w).toBe(false)
    const back = people(w)[1]
    for (const e of people(w)) delete e.playerCtl!.draft
    const { x, y } = back.pos
    const far = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([moveX, moveY]) => {
      const from = { ...back.pos }
      runTicks(w, new Map([[1, { moveX, moveY }]]), 1)
      return Math.hypot(back.pos.x - from.x, back.pos.y - from.y)
    })
    expect(Math.max(...far), `from ${x},${y}`).toBeGreaterThan(0.01)
    expect('calm' in w).toBe(false)
  })

  it('somebody who is only down is carried over with what they have', () => {
    const { w, crew: [ann, bram] } = room(2, { revives: 2 })
    kill(w, bram)
    takeExit(w, ann)
    expect(people(w)[1]).toBe(bram)
    expect(bram.playerCtl).toMatchObject({ cash: 41, downed: undefined })
  })

  it('three of four: all three are back, each in their own place, and nobody twice', () => {
    const { w, crew } = room(4)
    for (const slot of [3, 0, 2]) {
      kill(w, crew[slot])
      runTicks(w, new Map(), 3)
    }
    expect(outSlots(w)).toEqual([3, 0, 2])
    takeExit(w, crew[1])
    expect(people(w).map((e) => e.id)).toEqual(crew.map((e) => e.id))
    expect(new Set(people(w).map((e) => `${e.pos.x},${e.pos.y}`)).size).toBe(4)
    // And again, a floor further down.
    kill(w, people(w)[2])
    people(w).forEach((e) => (e.playerCtl!.draft = undefined))
    runTicks(w, new Map(), 1)
    expect(outSlots(w)).toEqual([2])
  })

  it('bled out beside a friend who was down as well, in casual too', () => {
    const { w, crew: [ann, bram] } = room(2, { mode: 'casual' })
    kill(w, bram)
    kill(w, ann)
    bram.playerCtl!.downed!.bleedTicks = 1
    // Two down and nobody up is the end of it, casual or not.
    runTicks(w, new Map(), 1)
    expect([w.gameOver, w.satOut]).toEqual([true, undefined])
  })
})

describe('the end is still the end', () => {
  it.each([1, 2, 4])('%i of you, all dead: the run is over, and nobody waits for a floor that does not come', (n) => {
    const { w, crew } = room(n)
    for (const e of crew) {
      kill(w, e)
      runTicks(w, new Map(), 2)
    }
    expect(w.gameOver).toBe(true)
    expect(outSlots(w)).toHaveLength(n - 1)
    const { floor } = w
    runTicks(w, new Map(), 90)
    expect([w.floor, w.gameOver, slots(w)]).toEqual([floor, true, []])
  })

  it('alone, nothing at all is written down', () => {
    const { w, crew: [ann] } = room(1)
    kill(w, ann)
    runTicks(w, new Map(), 5)
    expect(serializeWorld(w)).not.toHaveProperty('satOut')
    expect(cards(w)).toHaveLength(0)
  })
})

describe('the keycard in their pocket', () => {
  it('lies where they fell, and only that: the rest is gone', () => {
    const { w, crew: [, bram] } = room(2)
    kill(w, bram)
    runTicks(w, new Map(), 1)
    expect(cards(w).map((e) => e.pos)).toEqual([bram.pos])
    expect(w.entities.filter((e) => e.pickup)).toHaveLength(1)
    runTicks(w, new Map(), 60)
    expect(cards(w)).toHaveLength(1)
  })

  it('a friend walks over it and has it', () => {
    const { w, crew: [ann, bram] } = room(2)
    ann.loadout!.inventory = []
    kill(w, bram)
    runTicks(w, new Map(), 1)
    ann.pos = { ...bram.pos }
    runTicks(w, new Map(), 2)
    expect(cards(w)).toHaveLength(0)
    expect(ann.loadout!.inventory).toEqual([{ itemId: CARD, qty: 1 }])
  })
})

describe('nobody steps out in the name of somebody else', () => {
  it('the chair was taken by somebody new', () => {
    const { w, crew: [ann, bram] } = room(2)
    kill(w, bram)
    runTicks(w, new Map(), 1)
    const cleo = spawnPlayer(w, 1, 5, 5)
    expect(w.satOut).toBeUndefined()
    takeExit(w, ann)
    expect(people(w)).toEqual([ann, cleo])
  })

  it('they were given up', () => {
    const { w, crew: [ann, bram, cleo] } = room(3)
    kill(w, bram)
    kill(w, cleo)
    runTicks(w, new Map(), 1)
    takeAway(w, bram.id)
    expect(outSlots(w)).toEqual([2])
    takeAway(w, bram.id)
    takeAway(w, -1)
    takeExit(w, ann)
    expect(slots(w)).toEqual([0, 2])
  })
})

describe('saved while somebody sat out', () => {
  it('goes on to the byte as if nobody had closed the page', () => {
    const { w, crew: [, bram, cleo] } = room(3)
    kill(w, bram)
    runTicks(w, new Map(), 4)
    const again = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
    expect(outSlots(again)).toEqual([1])
    for (const x of [w, again]) {
      takeExit(x, x.byId.get(cleo.id)!)
      runTicks(x, new Map([[1, { moveX: 1 }]]), 90)
    }
    expect(slots(again)).toEqual([0, 1, 2])
    expectWorldEqual(again, w)
  })

  it('a save from before the rule says nothing of them, and opens', () => {
    const { w, crew: [ann, bram] } = room(2)
    kill(w, bram)
    runTicks(w, new Map(), 1)
    const old = serializeWorld(w)
    delete old.satOut
    const x = deserializeWorld(old)
    takeExit(x, x.byId.get(ann.id)!)
    expect([x.floor, slots(x)]).toEqual([2, [0]])
  })
})
