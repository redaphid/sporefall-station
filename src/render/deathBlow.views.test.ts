// Three witnesses to one death. The phone that ran the sim, the phone that heard
// about it over the radio ten times a second, and whoever plays the tape back
// next week all have to tell the same story: same body, same spot, same way
// down. Before deaths carried the killing blow, the second one was guessing.

import { describe, expect, it } from 'vitest'
import { createEventLog } from '../app/eventLog'
import { NetClientSession } from '../app/netClient'
import { NetHostSession } from '../app/netHost'
import type { RenderView } from '../app/session'
import { flush, LoopbackHub } from '../debug/loopback'
import type { Entity } from '../game/entity'
import type { Level } from '../game/levelgen/level'
import { spawnNpc } from '../game/populate'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { spawnProjectile } from '../game/systems/combat'
import { addStatus } from '../game/systems/statusFx'
import { arm, runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd, type SimEvent } from '../game/types'
import type { World } from '../game/world'
import { fakeArt, tank, trace, withoutBlow, type Scene } from './animTestkit'
import type { BodyTrack } from './displayBody'
import { isCrash } from './droneCrash'
import { EntityViews } from './sprites'

const art = fakeArt()

interface Fall {
  body?: BodyTrack
  start: number
}

/** One screen: the entity layer and its own event log, fed the way main.ts
 * feeds them, remembering every body it saw fall. */
class Screen {
  readonly falls = new Map<number, Fall>()
  private readonly views: EntityViews
  private readonly log = createEventLog()

  constructor(
    level: Level,
    private readonly hear: (e: SimEvent) => SimEvent = (e) => e,
    cast = art,
  ) {
    this.views = new EntityViews(cast, { tumble: true })
    this.views.setLevel(level)
  }

  /** Host and solo: every tick's events, whether or not a frame was drawn. */
  tick(w: World): void {
    this.log.afterTick(w.tick, w.events.map(this.hear))
  }

  draw(entities: readonly Entity[], tick: number, floor: number, alpha = 0.5): void {
    this.views.update(entities, alpha, tick, floor, this.log.entries)
    for (const g of (this.views as unknown as { ghosts: (Fall & { id: number })[] }).ghosts) {
      this.falls.set(g.id, { body: g.body, start: g.start })
    }
  }

  /** Client: once a frame, with whatever the radio brought. */
  frame(view: RenderView): void {
    this.log.frame(view.tick, view.events.map(this.hear))
    this.draw(view.entities, view.tick, view.floor)
  }
}

interface Coop {
  world: World
  player: Entity
  alice: Screen
  bob: Screen
  put: (kind: string, dx: number, dy: number, hp: number) => Entity
  step: (n: number, frameEvery?: number) => Promise<void>
}

/** Two phones in one room near the spawn, everybody else sent home. `hear` is
 * what both screens make of each event. */
const coop = async (hear?: (e: SimEvent) => SimEvent, cast = art): Promise<Coop> => {
  const hub = new LoopbackHub()
  const still = { sample: () => emptyInput() }
  const host = new NetHostSession(4242, 'Alice', still, hub.hostTransport)
  const link = hub.addCentral()
  const guest = new NetClientSession('Bob', still, link.transport)
  await host.start()
  await guest.start()
  link.connect()
  await flush()
  host.beginGame()
  await flush()
  expect(guest.phase).toBe('playing')
  for (const e of host.world.entities) if (e.ai) e.dead = true
  const player = host.world.entities.find((e) => e.playerCtl)!
  const alice = new Screen(host.world.level, hear, cast)
  const bob = new Screen(host.world.level, hear, cast)
  return {
    world: host.world,
    player,
    alice,
    bob,
    put: (kind, dx, dy, hp) => {
      const e = spawnNpc(host.world, kind, player.pos.x + dx, player.pos.y + dy)
      e.speed = 0
      e.health!.hp = hp
      return e
    },
    step: async (n, frameEvery = 1) => {
      for (let i = 0; i < n; i++) {
        host.tick()
        alice.tick(host.world)
        await flush(3)
        guest.tick()
        if (i % frameEvery !== 0) continue
        alice.draw(host.world.entities, host.world.tick, host.world.floor)
        bob.frame(guest.renderView())
      }
    },
  }
}

/** Point blank, fired and landed between two snapshots: the guest's phone never
 * shows the round, only a mutant that was there and is not. */
const unseenRivet = async (hear?: (e: SimEvent) => SimEvent, cast = art): Promise<Coop & { m: Entity }> => {
  const c = await coop(hear, cast)
  const m = c.put('mutant', 2, 0, 5)
  m.health!.max = 20
  await c.step(9)
  c.player.facing = 0
  spawnProjectile(c.world, c.player, 14, 30, 10)
  await c.step(40, 3)
  return { ...c, m }
}

describe('the host and the guest', () => {
  it('a rivet the guest never saw: the same body lands on the same spot by the same path', async () => {
    const { alice, bob, m } = await unseenRivet()
    const seen = alice.falls.get(m.id)?.body
    expect(seen?.throw).toMatchObject({ source: 'blow', dirX: 1, dirY: 0 })
    expect(bob.falls.get(m.id)?.body).toEqual(seen)
  })

  it('and how it used to be: without the blow, the guest watches a different death', async () => {
    const { alice, bob, m } = await unseenRivet(withoutBlow)
    expect(alice.falls.get(m.id)?.body?.throw.source).toBe('projectile')
    expect(bob.falls.has(m.id)).toBe(true)
    expect(bob.falls.get(m.id)?.body).toBeUndefined() // a topple: a guest is never told anyone's max hp
  })

  it('a drone goes down the same spiral on both phones, and on both it is a drone', async () => {
    const { alice, bob, m } = await unseenRivet(undefined, fakeArt({}, {}, { mutant: 'spore-drone' }))
    const seen = alice.falls.get(m.id)?.body
    expect(seen && isCrash(seen)).toBe(true)
    expect(seen?.throw.dirX).toBe(1)
    expect(bob.falls.get(m.id)?.body).toEqual(seen)
  })

  it('a rocket into a crowd: every body its own way, the same way on both phones, and the spire stays rooted', async () => {
    const c = await coop()
    const crowd = [c.put('mutant', 2, 0, 4), c.put('acolyte', 2.4, 1.1, 4), c.put('sporeling', 1.2, 1.2, 4)]
    const spire = c.put('hivespire', 2.6, 0.4, 4)
    await c.step(9)
    c.player.facing = 0.2
    spawnProjectile(c.world, c.player, 5, 14, 10, 0, undefined, { explodeRadius: 2.2, explodeDamage: 60 })
    await c.step(50)
    const paths = crowd.map((m) => c.alice.falls.get(m.id)?.body)
    for (const b of paths) expect(b?.throw.source).toBe('blow')
    expect(new Set(paths.map((b) => `${b!.throw.dirX},${b!.throw.dirY}`)).size).toBe(3)
    crowd.forEach((m, i) => expect(c.bob.falls.get(m.id)?.body, m.archetype).toEqual(paths[i]))
    for (const s of [c.alice, c.bob]) {
      expect(s.falls.has(spire.id)).toBe(true)
      expect(s.falls.get(spire.id)?.body).toBeUndefined()
    }
  })
})

describe('the tape', () => {
  const EAST: Map<number, Partial<InputCmd>> = new Map([[0, { attack: true, aimX: 1, aimY: 0 }]])

  /** One corridor, one Scatter Funnel, watched from a save. */
  const watch = (w: World, frameEvery: number, hear?: (e: SimEvent) => SimEvent): Screen => {
    const screen = new Screen(w.level, hear)
    for (let i = 0; i < 120; i++) {
      runTicks(w, EAST, 1)
      screen.tick(w)
      if (i % frameEvery === 0) screen.draw(w.entities, w.tick, w.floor)
    }
    return screen
  }

  it('played back from a save at a third of the frame rate, every body falls as it fell', () => {
    const w = worldFromRows(walledRoom(24, 12), { seed: 31 })
    const p = tank(w, 5.5, 5.5)
    arm(p, 'scatterFunnel')
    for (const [x, y] of [[8.5, 5.5], [10.2, 5.2], [12, 6.1]]) {
      const m = spawnNpc(w, 'mutant', x, y)
      m.speed = 0
      m.health = { hp: 6, max: 16, iframes: 0 }
    }
    runTicks(w, new Map(), 2)
    const save = JSON.stringify(serializeWorld(w))
    const live = watch(w, 1)
    const tape = watch(deserializeWorld(JSON.parse(save)), 3)
    expect([...live.falls.values()].filter((f) => f.body).length).toBeGreaterThanOrEqual(2)
    expect(tape.falls).toEqual(live.falls)
  })
})

describe('a death that did not say', () => {
  /** A still mutant with 28 to its name and a rivet coming from the west: 14 of
   * 28 is a whole 50%, so what the event says and what the eye saw agree. */
  const duel = (): Scene => {
    const w = worldFromRows(walledRoom(20, 10), { seed: 5 })
    const p = tank(w, 4.5, 5.5)
    arm(p, 'rivetDriver')
    const m = spawnNpc(w, 'mutant', 9.5, 5.5)
    m.speed = 0
    m.health = { hp: 14, max: 28, iframes: 0 }
    return { w, focus: [m], before: () => {}, n: 90, inputs: new Map([[0, { attack: true, aimX: 1, aimY: 0 }]]) }
  }

  it('told or worked out, the fall is the same, frame for frame', () => {
    const told = Object.values(trace(duel(), art, { tumble: true }))
    const worked = Object.values(trace(duel(), art, { tumble: true, events: 'bare' }))
    expect(told[0].filter((f) => f.ghost).length).toBeGreaterThan(30)
    expect(told).toEqual(worked)
  })

  it('a burn puts it down where it stood, even with a hostile standing right there', () => {
    const w = worldFromRows(walledRoom(20, 10), { seed: 5 })
    tank(w, 8.5, 5.5)
    const m = spawnNpc(w, 'mutant', 9.5, 5.5)
    m.speed = 0
    m.health = { hp: 2, max: 2, iframes: 0 } // small enough that one lick of flame is half of it
    const screen = new Screen(w.level)
    for (let i = 0; i < 60; i++) {
      if (i === 5) addStatus(w, m, 'burning', 300)
      runTicks(w, new Map(), 1)
      screen.tick(w)
      screen.draw(w.entities, w.tick, w.floor)
    }
    expect(screen.falls.has(m.id)).toBe(true)
    expect(screen.falls.get(m.id)?.body).toBeUndefined()
  })
})
