// The station keeps a list by the lift: who went, and how many of them. Nobody reads
// it before the end, and nothing on it was ever written twice.

import { describe, expect, it } from 'vitest'
import { HostSession } from '../app/hostSession'
import { worldDigest } from '../debug/worldDigest'
import { spawnNpc } from './populate'
import { spawnPlayer } from './player'
import { deserializeWorld, serializeWorld, type WorldJson } from './serialize'
import { applyDamage, kill } from './systems/combat'
import { shock } from './systems/interactions'
import { nextFloor } from './systems/missions'
import { destroyObject, spawnObject } from './systems/objects'
import { applyStatus } from './systems/statusFx'
import { expectWorldEqual, loadFixtureJson, runTicks, walledRoom, worldFromRows } from './testkit'
import { emptyInput } from './types'
import { farewell } from './went'
import { createWorld, type World } from './world'

const room = (): World => {
  const w = worldFromRows(walledRoom(20, 12), { hostile: false })
  w.mission = { ...w.mission, complete: false, exitUnlocked: false }
  return w
}
const still = new Map([[0, emptyInput()]])
const json = (w: World): WorldJson => JSON.parse(JSON.stringify(serializeWorld(w))) as WorldJson

describe('who went', () => {
  it('counts by kind, in the order the kinds first fell', () => {
    const w = room()
    const ids = ['shopkeeper', 'gloamhound', 'shopkeeper', 'warden', 'shopkeeper']
    for (const [i, kind] of ids.entries()) kill(w, spawnNpc(w, kind, 3 + i, 3))
    expect(w.went).toEqual({ shopkeeper: 3, gloamhound: 1, warden: 1 })
    expect(Object.keys(w.went!)).toEqual(['shopkeeper', 'gloamhound', 'warden'])
  })

  it('nobody yet is an empty list, not a missing one', () => {
    expect(room().went).toEqual({})
    expect(createWorld(7, 1).went).toEqual({})
  })

  it('a shot, a fire that goes on without you, a blow from one of theirs: a body is a body', () => {
    const w = room()
    const me = spawnPlayer(w, 0, 3, 6)
    const shot = spawnNpc(w, 'warden', 8, 3)
    applyDamage(w, shot, 9999, me.pos.x, me.pos.y, 0, me.id)
    const burnt = spawnNpc(w, 'shopkeeper', 12, 6)
    burnt.health!.hp = 1
    applyStatus(w, burnt, 'burning', 300)
    const theirs = spawnNpc(w, 'gloamhound', 16, 3)
    applyDamage(w, theirs, 9999, shot.pos.x, shot.pos.y, 0, shot.id)
    runTicks(w, still, 90)
    expect(w.went).toEqual({ warden: 1, gloamhound: 1, shopkeeper: 1 })
  })

  it('one body falls once, whatever hits it on the same tick', () => {
    const w = room()
    const cook = spawnNpc(w, 'shopkeeper', 8, 5)
    for (let i = 0; i < 4; i++) kill(w, cook)
    applyDamage(w, cook, 50, 1, 1, 0, -1)
    runTicks(w, still, 5)
    expect(w.went).toEqual({ shopkeeper: 1 })
  })

  it('players are not on it: down, down again, or dead for good', () => {
    const w = room()
    const [me, friend] = [spawnPlayer(w, 0, 3, 6), spawnPlayer(w, 1, 5, 6)]
    kill(w, me)
    kill(w, me)
    w.revivesLeft = 0
    kill(w, friend)
    expect(friend.dead).toBe(true)
    expect(w.went).toEqual({})
  })

  it('nor is a barrel, nor anything else that only breaks', () => {
    const w = room()
    destroyObject(w, spawnObject(w, 'barrel', 8, 5), -1)
    runTicks(w, still, 30)
    expect(w.events.some((e) => e.type === 'death')).toBe(false)
    expect(w.went).toEqual({})
  })

  it('not even a crate that a puddle takes, the way it takes the ones standing in it', () => {
    const w = room()
    const crate = spawnObject(w, 'crate', 8, 5)
    const frog = spawnNpc(w, 'shopkeeper', 9, 5)
    frog.health!.hp = 1
    for (const e of [crate, frog]) applyStatus(w, e, 'wet', 300)
    shock(w, frog)
    expect([crate.dead, frog.dead]).toEqual([true, true])
    expect(w.went).toEqual({ shopkeeper: 1 })
  })

  it('whoever falls when the run is over did not go before you', () => {
    const w = room()
    kill(w, spawnNpc(w, 'shopkeeper', 8, 5))
    w.gameOver = true
    kill(w, spawnNpc(w, 'shopkeeper', 9, 5))
    expect(w.went).toEqual({ shopkeeper: 1 })
  })

  it('counting changes nothing else: the same world, tick by tick, with the list and without', () => {
    const play = (counting: boolean) => {
      const w = createWorld(22, 3)
      const s = new HostSession(22, { sample: emptyInput })
      s.world = w
      spawnPlayer(w, 0, w.level.spawn.x + 0.5, w.level.spawn.y + 0.5)
      for (let i = 0; i < 6; i++) {
        const foe = spawnNpc(w, i % 2 ? 'warden' : 'gloamhound', w.level.spawn.x + 1 + (i % 3), w.level.spawn.y + 1)
        if (i < 3) applyStatus(w, foe, 'burning', 600)
        foe.health!.hp = Math.min(foe.health!.hp, 20)
      }
      if (!counting) delete w.went
      runTicks(w, new Map([[0, { ...emptyInput(), fire: true }]]), 600)
      return w
    }
    const [with_, without] = [play(true), play(false)]
    expect(without.went).toBeUndefined()
    expect(Object.values(with_.went!).reduce((a, b) => a + b, 0)).toBeGreaterThan(0)
    expect(worldDigest(with_)).not.toBe(worldDigest(without)) // the list is part of the world
    delete with_.went
    expect(worldDigest(with_)).toBe(worldDigest(without))
  })
})

describe('the list goes where the run goes', () => {
  it('down the lift, floor after floor', () => {
    const w = createWorld(7, 1)
    spawnPlayer(w, 0, w.level.spawn.x, w.level.spawn.y)
    kill(w, spawnNpc(w, 'shopkeeper', 5, 5))
    nextFloor(w)
    kill(w, spawnNpc(w, 'shopkeeper', 5, 5))
    nextFloor(w)
    expect(w.floor).toBe(3)
    expect(w.went).toEqual({ shopkeeper: 2 })
  })

  it('into a save and out of it, and on from there', () => {
    const w = room()
    kill(w, spawnNpc(w, 'gloamhound', 8, 5))
    kill(w, spawnNpc(w, 'shopkeeper', 8, 5))
    const back = deserializeWorld(json(w))
    expectWorldEqual(back, w)
    expect(Object.keys(back.went!)).toEqual(['gloamhound', 'shopkeeper'])
    kill(back, spawnNpc(back, 'shopkeeper', 8, 5))
    expect(back.went).toEqual({ gloamhound: 1, shopkeeper: 2 })
    expect(w.went).toEqual({ gloamhound: 1, shopkeeper: 1 }) // two worlds, two lists
  })

  it('a moment kept for the rewind stays as it was', () => {
    const w = room()
    kill(w, spawnNpc(w, 'shopkeeper', 8, 5))
    const kept = serializeWorld(w)
    const again = deserializeWorld(kept)
    kill(w, spawnNpc(w, 'shopkeeper', 8, 5))
    kill(again, spawnNpc(again, 'robot', 8, 5))
    expect(kept.went).toEqual({ shopkeeper: 1 })
    expect(again.went).toEqual({ shopkeeper: 1, robot: 1 })
  })

  it('a run nobody has fallen in yet is saved as one, and still counts afterwards', () => {
    const back = deserializeWorld(json(room()))
    expect(back.went).toEqual({})
  })

  it('a save from before there was a list never gets one, not even half', () => {
    const old = loadFixtureJson('cut-the-head')
    expect('went' in old).toBe(false)
    const w = deserializeWorld(old)
    kill(w, spawnNpc(w, 'shopkeeper', 8, 5))
    runTicks(w, still, 30)
    expect('went' in w).toBe(false)
    expect('went' in json(w)).toBe(false)
    w.gameOver = true
    expect(farewell(w)).toEqual({})
  })

  it('"Run it back" and a new seed start from nobody', () => {
    const s = new HostSession(7, { sample: emptyInput })
    kill(s.world, spawnNpc(s.world, 'shopkeeper', 5, 5))
    s.restart()
    expect(s.world.went).toEqual({})
    kill(s.world, spawnNpc(s.world, 'shopkeeper', 5, 5))
    s.restart(8)
    expect(s.world.went).toEqual({})
  })

  it('and is read out once the run is over, not before', () => {
    const s = new HostSession(7, { sample: emptyInput })
    kill(s.world, spawnNpc(s.world, 'shopkeeper', 5, 5))
    expect(s.renderView().went).toBeUndefined()
    s.world.gameOver = true
    expect(s.renderView().went).toEqual({ shopkeeper: 1 })
  })
})
