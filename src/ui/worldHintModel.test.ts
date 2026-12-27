// @vitest-environment happy-dom
//
// The events that used to pass in silence (#18), driven by the real sim on an
// authored corridor: the player acts, the systems answer, and the toast says
// what happened. The last suite reads the toast off the screen, on a guest.

import { describe, expect, it } from 'vitest'
import { netGuest, SELF, wire } from '../app/netGuestTestkit'
import { OBJECTS } from '../game/data/objects'
import { makeEntity, type Entity } from '../game/entity'
import { levelFromJson } from '../game/levelgen/levelText'
import { spawnNpc } from '../game/populate'
import { spawnPlayer } from '../game/player'
import { spawnObject } from '../game/systems/objects'
import { runTicks } from '../game/testkit'
import type { InputCmd, SimEvent } from '../game/types'
import { addEntity, worldFromState, type World } from '../game/world'
import { createScreens } from './screens'
import { createWorldHint, WORLD_HINT_COOLDOWN_TICKS, type WorldHint } from './worldHintModel'

const ROWS = ['#############', '#.@.........#', '#############']
const DOOR_X = 6

/** An open door at (6,1) and the player on the tile before it. */
const corridor = (): { w: World; p: Entity; door: Entity } => {
  const w = worldFromState({ level: levelFromJson({ rows: ROWS }), floor: 3 })
  const door = makeEntity('door', 'door', DOOR_X + 0.5, 1.5, 0.5)
  door.door = { open: true, locked: false, lockLevel: 0 }
  door.interact = { verb: 'open', range: 1.3 }
  addEntity(w, door)
  return { w, p: spawnPlayer(w, 0, 5.5, 1.5), door }
}

const nameOf = (archetype: string): string => OBJECTS[archetype]?.name ?? archetype
const press = { interact: true }
const saw = (w: World, type: SimEvent['type']): boolean => w.events.some((e) => e.type === type)

/** Run one tick with `slot` doing `cmd`, and return the toast `p` reads. */
const step = (w: World, p: Entity, hint: WorldHint, cmd: Partial<InputCmd> = {}, slot = 0): string | undefined => {
  runTicks(w, new Map([[slot, cmd]]), 1)
  return hint.update({ tick: w.tick, events: w.events, self: p, entities: w.entities })
}
const stand = (e: Entity, x: number): void => {
  e.pos.x = e.prevPos.x = x
}

describe('a door that will not shut', () => {
  it('tells the player standing in it', () => {
    const { w, p } = corridor()
    stand(p, DOOR_X + 0.5)
    expect(step(w, p, createWorldHint(nameOf), press)).toBe("Door blocked. You're standing in it")
    expect(saw(w, 'doorBlocked')).toBe(true)
  })

  it('names the body in the way', () => {
    const { w, p } = corridor()
    const npc = spawnNpc(w, 'mutant', DOOR_X + 0.6, 1.5)
    npc.status = { stun: 999, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
    expect(step(w, p, createWorldHint(nameOf), press)).toBe('Door blocked. mutant is standing in it')
  })

  it('says a teammate is in the way, and tells that teammate too', () => {
    const { w, p } = corridor()
    const mate = spawnPlayer(w, 1, DOOR_X + 0.6, 1.5)
    const mateHint = createWorldHint(nameOf)
    expect(step(w, p, createWorldHint(nameOf), press)).toBe('Door blocked. A teammate is standing in it')
    expect(mateHint.update({ tick: w.tick, events: w.events, self: mate, entities: w.entities })).toBe("Door blocked. You're standing in it")
  })

  it('says nothing to a player across the floor', () => {
    const { w } = corridor()
    const far = spawnPlayer(w, 1, 10.5, 1.5)
    spawnNpc(w, 'mutant', DOOR_X + 0.6, 1.5).status = { stun: 999, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
    expect(step(w, far, createWorldHint(nameOf), press)).toBeUndefined()
    expect(saw(w, 'doorBlocked')).toBe(true)
  })

  it('shows once per cooldown however often the player mashes the button', () => {
    const { w, p } = corridor()
    stand(p, DOOR_X + 0.5)
    const hint = createWorldHint(nameOf)
    let shown = 0
    for (let t = 0; t < WORLD_HINT_COOLDOWN_TICKS * 2 + 10; t++) if (step(w, p, hint, t % 2 === 0 ? press : {})) shown++
    expect(shown).toBe(3)
  })

  it('does not hold a new run to the old run\'s cooldown', () => {
    const hint = createWorldHint(nameOf)
    const old = corridor()
    old.w.tick = 5000
    stand(old.p, DOOR_X + 0.5)
    expect(step(old.w, old.p, hint, press)).toBeDefined()
    const fresh = corridor()
    stand(fresh.p, DOOR_X + 0.5)
    expect(step(fresh.w, fresh.p, hint, press)).toBeDefined()
  })

  it('stays quiet when the door does shut', () => {
    const { w, p, door } = corridor()
    expect(step(w, p, createWorldHint(nameOf), press)).toBeUndefined()
    expect(door.door!.open).toBe(false)
  })
})

describe('cutting the power', () => {
  const powered = () => {
    const c = corridor()
    c.door.door = { open: false, locked: true, lockLevel: 2, sealKind: 'power', wing: 'wing1' }
    stand(c.p, 9.5)
    const gen = spawnObject(c.w, 'generator', 10, 1)
    gen.wing = 'wing1'
    return c
  }

  it('says what it did, once, and the hatch it names really unlocked', () => {
    const { w, p, door } = powered()
    const hint = createWorldHint(nameOf)
    expect(w.alarm).toBe(0)
    expect(step(w, p, hint, press)).toBe('Power cut, alarm up')
    expect(w.alarm, 'the price of it').toBe(1)
    expect(door.door!.locked).toBe(true)
    expect(step(w, p, hint)).toBe('Power cut, alarm up. Hatch unlocked')
    expect(door.door!.locked).toBe(false)
    for (let t = 0; t < 200; t++) expect(step(w, p, hint)).toBeUndefined()
  })

  it('says the same of a generator that was shot, which is as good as a hack', () => {
    const { w, p, door } = powered()
    stand(p, 8)
    p.health!.max = p.health!.hp = 1e6
    const hint = createWorldHint(nameOf)
    const said: string[] = []
    for (let t = 0; t < 150; t++) {
      const text = step(w, p, hint, { attack: true, aimX: 1 })
      if (text) said.push(text)
    }
    expect(said, 'one line: the hatch answers a shot in the same tick').toEqual(['Power cut, alarm up. Hatch unlocked'])
    expect(w.alarm).toBeGreaterThan(0)
    expect(door.door!.locked).toBe(false)
  })

  it('promises no hatch when a blast got there first', () => {
    const { w, p, door } = powered()
    Object.assign(door.door!, { open: true, locked: false })
    const hint = createWorldHint(nameOf)
    expect(step(w, p, hint, press)).toBe('Power cut, alarm up')
    for (let t = 0; t < 30; t++) expect(step(w, p, hint)).toBeUndefined()
  })

  it('does not say that it woke the sleepers, because it does not', () => {
    const { w, p } = powered()
    const sleeper = spawnNpc(w, 'mutant', 1.5, 1.5)
    sleeper.ai!.dormant = true
    step(w, p, createWorldHint(nameOf), press)
    for (let t = 0; t < 60; t++) step(w, p, createWorldHint(nameOf))
    expect(sleeper.ai!.dormant).toBe(true)
  })

  it('tells the teammate who did not do it, who pays for it too', () => {
    const { w } = powered()
    const mate = spawnPlayer(w, 1, 2.5, 1.5)
    const hint = createWorldHint(nameOf)
    expect(step(w, mate, hint, press)).toBe('Power cut, alarm up')
    expect(step(w, mate, hint)).toBe('Power cut, alarm up. Hatch unlocked')
  })
})

describe('the Spore Node runs out of patience', () => {
  it('says so once, to the whole party, on the tick it bursts', () => {
    const { w, p } = corridor()
    const mate = spawnPlayer(w, 1, 2.5, 1.5)
    const node = spawnObject(w, 'sporeNode', 11, 1)
    Object.assign(w.mission, { template: 'contain', targetEntityId: node.id, complete: false, bloomTick: w.tick + 4 })
    const [mine, theirs] = [createWorldHint(nameOf), createWorldHint(nameOf)]
    const said: [number, string | undefined, string | undefined][] = []
    for (let t = 0; t < 200; t++) {
      const text = step(w, p, mine)
      const heard = theirs.update({ tick: w.tick, events: w.events, self: mate, entities: w.entities })
      if (text ?? heard) said.push([w.tick, text, heard])
      if (!w.mission.bloomed) expect(said).toEqual([])
    }
    const line = 'The Spore Node bloomed. Spores all around it'
    expect(said).toEqual([[w.mission.bloomTick! + 1, line, line]])
  })
})

describe('growth coming off a hatch', () => {
  const overgrown = () => {
    const c = corridor()
    const node = spawnObject(c.w, 'sporeNode', 11, 1)
    c.door.door = { open: false, locked: true, lockLevel: 0, overgrown: true, growthHp: 1, nodeId: node.id }
    return { ...c, node }
  }

  it('says so when the Spore Node dies, however far the hatch is', () => {
    const { w, p, door, node } = overgrown()
    stand(p, 1.5)
    node.dead = true
    expect(step(w, p, createWorldHint(nameOf))).toBe('The growth died. Its hatch is open')
    expect(door.door!.open).toBe(true)
  })

  it('says so when fire eats it nearby', () => {
    const { w, p, door } = overgrown()
    const hint = createWorldHint(nameOf)
    door.fx = { burning: { until: 999 } }
    let text: string | undefined
    for (let t = 0; t < 30 && !text; t++) text = step(w, p, hint)
    expect(text).toBe('Fire ate the growth. The hatch is open')
  })
})

describe('using a machine', () => {
  const vendor = () => {
    const c = corridor()
    stand(c.p, 9.5)
    spawnObject(c.w, 'vending', 10, 1)
    return c
  }

  it('says what the dispenser paid, and the scrip is really there', () => {
    const { w, p } = vendor()
    const before = p.playerCtl!.cash
    expect(step(w, p, createWorldHint(nameOf), press)).toBe('Nutrient Dispenser: +10 scrip. That was the last of it')
    expect(p.playerCtl!.cash - before).toBe(10)
  })

  it("stays quiet for a teammate's payout", () => {
    const { w } = vendor()
    const mate = spawnPlayer(w, 1, 2.5, 1.5)
    expect(step(w, mate, createWorldHint(nameOf), press)).toBeUndefined()
    expect(saw(w, 'use')).toBe(true)
  })
})

it.each<SimEvent>([
  { type: 'doorBlocked', entityId: 404, byId: 405 },
  { type: 'use', entityId: 404, byId: 1 },
  { type: 'sealOpen', entityId: 404, via: 'fire' },
])('survives $type naming entities this peer has never seen', (ev) => {
  const self = makeEntity('player', 'player', 5, 5)
  self.id = 1
  const hint = createWorldHint(nameOf)
  expect(hint.update({ tick: 1, events: [ev], self, entities: [self] })).toBeUndefined()
  expect(hint.update({ tick: 2, events: [ev], self: undefined, entities: [] })).toBeUndefined()
})

describe('on a co-op guest', () => {
  it('puts the reason on screen, even when it lands between two frames of a tick', async () => {
    const g = await netGuest()
    const mount = document.createElement('div')
    const screens = createScreens(mount)
    const frame = (): void => screens.update(g.session.renderView())
    g.snap({ ...wire(9, 'door'), hpPct: 0 }, { ...wire(43, 'mutant'), x: 5.2 })
    g.session.tick()
    frame()
    g.events({ type: 'doorBlocked', entityId: 9, byId: SELF })
    frame()
    g.session.tick()
    frame()
    expect(mount.textContent).toContain("Door blocked. You're standing in it")
  })
})

describe('everybody on one sofa reads one line', () => {
  const evening = () => {
    const c = corridor()
    const mate = spawnPlayer(c.w, 1, 9.5, 1.5)
    const hint = createWorldHint(nameOf)
    const both = (slot: number, cmd: Partial<InputCmd>, sofa: number[] | undefined = [1]): string | undefined => {
      runTicks(c.w, new Map([[slot, cmd]]), 1)
      return hint.update({ tick: c.w.tick, events: c.w.events, self: c.p, entities: c.w.entities, ...(sofa && { sofa }) })
    }
    return { ...c, mate, both }
  }

  it('whoever stands in the door is called by name, player one too', () => {
    const a = evening()
    stand(a.mate, DOOR_X + 0.5)
    expect(a.both(0, press)).toBe('Door blocked. P2 is standing in it')
    const b = evening()
    stand(b.p, DOOR_X + 0.5)
    expect(b.both(0, press)).toBe('Door blocked. P1 is standing in it')
  })

  it('player two alone at a blocked door is told, with player one at the far end', () => {
    const { w, p, mate, both } = evening()
    stand(p, 1.5)
    stand(mate, 7.6)
    const npc = spawnNpc(w, 'mutant', DOOR_X + 0.4, 1.5)
    npc.status = { stun: 999, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
    expect(both(1, press)).toBe('Door blocked. mutant is standing in it')
  })

  it('a dispenser says who had the last of it; a friend’s on another phone is still none of our business', () => {
    const run = (sofa?: number[]) => {
      const e = evening()
      spawnObject(e.w, 'vending', 10, 1)
      return e.both(1, press, sofa)
    }
    expect(run([1])).toBe('P2 · Nutrient Dispenser: +10 scrip. That was the last of it')
    const c = evening()
    spawnObject(c.w, 'vending', 10, 1)
    runTicks(c.w, new Map([[1, press]]), 1)
    expect(createWorldHint(nameOf).update({ tick: c.w.tick, events: c.w.events, self: c.p, entities: c.w.entities })).toBeUndefined()
  })

  it('fire opens a hatch beside player two, with player one far off', () => {
    const { w, p, mate, door, both } = evening()
    const node = spawnObject(w, 'sporeNode', 11, 1).id
    door.door = { open: false, locked: true, lockLevel: 0, overgrown: true, growthHp: 1, nodeId: node }
    door.fx = { burning: { until: 999 } }
    stand(p, DOOR_X - 8.2)
    stand(mate, DOOR_X - 2)
    let text: string | undefined
    for (let t = 0; t < 30 && !text; t++) text = both(1, {})
    expect(text).toBe('Fire ate the growth. The hatch is open')
  })

  it('nobody at all on this screen: not a word, whatever happens out there', () => {
    const { w } = corridor()
    const events = [{ type: 'powerCut', wing: 'wing1', byId: 77, x: 1, y: 1 } as unknown as World['events'][number]]
    expect(createWorldHint(nameOf).update({ tick: w.tick, events, self: undefined, entities: w.entities })).toBeUndefined()
  })
})
