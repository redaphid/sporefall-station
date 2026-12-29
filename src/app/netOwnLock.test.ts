// Bram is good with locks, and would like their own phone to notice.
//
// Odile hosts and Bram kneels at a door. What Bram's screen says of it, the ring, the
// button and the tag, is held against what Odile's would have said, tick by tick.

import { describe, expect, it } from 'vitest'
import { makeEntity } from '../game/entity'
import { SnapFlags } from '../game/snapshot'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import { addEntity } from '../game/world'
import { computeTouchLabels } from '../input/touchLabels'
import { createPickTracker, type PickUi } from '../render/pickModel'
import { coopRig, FRAME } from './earshotTestkit'
import { WAITING_AFTER_TICKS } from './linkHealth'
import { netGuest, SELF, wire } from './netGuestTestkit'
import type { RenderView } from './session'

const TICK = 2 * FRAME
interface Seen extends PickUi {
  use: string
}

const atTheLock = async (lockLevel = 2) => {
  const [thumbs, odilesThumbs]: Partial<InputCmd>[] = [{}, {}]
  const rig = await coopRig({
    makeWorld: (seed) => worldFromRows(walledRoom(30, 9), { seed, hostile: false }),
    guestInput: () => ({ sample: () => ({ ...emptyInput(), aimX: 1, ...thumbs }) }),
    hostInput: { sample: () => ({ ...emptyInput(), aimX: -1, ...odilesThumbs }) },
  })
  const { world } = rig.hostSession
  const [odile, bram] = [0, 1].map((n) => world.entities.find((e) => e.playerCtl?.playerId === n)!)
  Object.assign(odile.pos, { x: 20.5, y: 4.5 })
  Object.assign(bram.pos, { x: 6.5, y: 4.5 })
  const door = makeEntity('door', 'door', 7.5, 4.5, 0.5)
  door.door = { open: false, locked: true, lockLevel }
  door.interact = { verb: 'open', range: 1.3 }
  addEntity(world, door)
  const reader = () => {
    const tracker = createPickTracker()
    return (v: RenderView): Seen => ({ use: computeTouchLabels(v).use, ...tracker.update(v) })
  }
  const [brams, odiles] = [reader(), reader()]
  let bramSees: Seen = { use: '' }
  let truth: Seen = { use: '' }
  rig.guest.readers.push((v) => (bramSees = brams(v)))
  rig.host.readers.push((v) => (truth = odiles({ ...v, self: bram })))
  const each: { see: (brams: Seen, truth: Seen) => void } = { see: () => {} }
  const step = async (n: number, asleep: 'nobody' | 'odile' = 'nobody'): Promise<void> => {
    for (let i = 0; i < n; i++) {
      if (asleep === 'nobody') rig.host.frame(TICK)
      await rig.deliver()
      rig.guest.frame(TICK)
      each.see(bramSees, truth)
    }
  }
  const press = async (whose = thumbs): Promise<void> => {
    whose.interact = true
    await step(1)
    whose.interact = false
    await step(5)
  }
  await step(10)
  return { ...rig, world, door, odile, bram, thumbs, odilesThumbs, step, press, each, sees: () => bramSees, truth: () => truth }
}

describe('a friend picks a lock', () => {
  it('reads what the host would have read there, from the first moment to the last', async () => {
    const { sees, press, step, each, door } = await atTheLock()
    expect(sees()).toMatchObject({ use: 'Pick lock', prompt: { text: 'Pick lock · 3.5s' } })
    const apart: number[] = []
    const words = new Set<string>()
    each.see = (brams, truth) => {
      words.add(`${brams.use}${brams.prompt ? ` / ${brams.prompt.text}` : ''}`)
      if (brams.ring && truth.ring) apart.push(Math.abs(brams.ring.progress - truth.ring.progress))
    }
    await press()
    expect(sees()).toMatchObject({ use: 'Picking…', ring: { doorId: door.id } })
    await step(130)
    expect(door.door!.open).toBe(true)
    expect(apart.length).toBeGreaterThan(90)
    expect(Math.max(...apart)).toBeLessThan(0.05)
    // Nothing in between: no lock to pick again for the blink before the door is seen to open.
    expect([...words]).toEqual(['Pick lock / Pick lock · 3.5s', 'Picking…', 'Close'])
    expect(sees().ring).toBeUndefined()
  })

  it('the ring only ever grows, and is never full before the door is open', async () => {
    const { press, step, each } = await atTheLock()
    const ring: number[] = []
    each.see = (brams) => brams.ring && ring.push(brams.ring.progress)
    await press()
    await step(130)
    expect(ring).toEqual([...ring].sort((a, b) => a - b))
    expect(ring.at(-1)).toBeLessThan(1)
  })

  it('walks off, or is hit: the button goes back, and says why', async () => {
    const { thumbs, press, step, sees, truth, bram, world, door } = await atTheLock()
    await press()
    thumbs.moveX = -1
    await step(5)
    thumbs.moveX = 0
    await step(5)
    expect(sees().toast?.text).toBe('Pick broken — stand still!')
    expect(sees().ring).toBeUndefined()
    Object.assign(bram.pos, { x: 6.5, y: 4.5 })
    await step(5)
    expect([sees().use, truth().use]).toEqual(['Pick lock', 'Pick lock'])
    await press()
    expect(sees().use).toBe('Picking…')
    bram.health!.iframes = 0 // the grace of a fresh arrival
    const spark = makeEntity('projectile', 'bullet', 6.5, 5.6, 0.1)
    spark.projectile = { ownerId: -1, damage: 1, ttl: 30 }
    spark.vel.y = -8
    addEntity(world, spark)
    await step(12)
    expect(bram.health!.hp).toBeLessThan(bram.health!.max)
    expect(sees()).toMatchObject({ use: 'Pick lock', toast: { text: 'Pick broken — you got hit!' } })
    expect(door.door!.locked).toBe(true)
  })

  it('a door that is not to be picked: not a frame of "Picking…"', async () => {
    const { press, step, each, door, bram } = await atTheLock()
    door.door!.sealKind = 'keycard'
    await step(5)
    const words = new Set<string>()
    each.see = (brams) => words.add(brams.ring ? 'a ring' : brams.use)
    await press()
    await step(30)
    expect(bram.playerCtl!.channel).toBeUndefined()
    expect([...words]).toHaveLength(1)
    expect([...words]).not.toContain('Picking…')
    expect([...words]).not.toContain('a ring')
  })

  it('a second press does not start it again', async () => {
    const { press, step, sees } = await atTheLock()
    await press()
    await step(40)
    const before = sees().ring!.progress
    await press()
    expect(sees().ring!.progress).toBeGreaterThan(before)
  })

  it('two at one door: each reads their own, and whoever is second is not told of a broken pick', async () => {
    const { press, step, each, sees, truth, door, odile, bram, odilesThumbs } = await atTheLock()
    Object.assign(odile.pos, { x: 8.5, y: 4.5 })
    await step(5)
    await press(odilesThumbs)
    expect(odile.playerCtl!.channel).toBeDefined()
    expect(sees()).toMatchObject({ use: 'Pick lock', prompt: { text: 'Pick lock · 3.5s' } })
    expect(sees().ring).toBeUndefined()
    await step(50)
    await press()
    expect(odile.playerCtl!.channel!.ticksLeft).toBeLessThan(bram.playerCtl!.channel!.ticksLeft - 40)
    expect(sees().ring!.progress).toBeCloseTo(truth().ring!.progress, 1)
    const words = new Set<string>()
    each.see = (brams) => words.add(brams.use) && expect(brams.toast).toBeUndefined()
    await step(60)
    expect(door.door!.open).toBe(true)
    expect(sees().ring).toBeUndefined()
    // Odile stands close: a friend's phone will not swear that the doorway is clear.
    expect([...words]).toEqual(['Picking…', 'Try door'])
  })

  it('a lock that takes its time stays "Picking…" while the host\'s phone is dark, and the ring stands', async () => {
    const { press, step, sees } = await atTheLock()
    await press()
    await step(WAITING_AFTER_TICKS + 5, 'odile')
    const stood = sees().ring!.progress
    await step(300, 'odile')
    expect(sees().ring!.progress).toBe(stood)
    expect(sees().use).toBe('Picking…')
  })
})

describe('what must not hang about', () => {
  const picking = async () => {
    const g = await netGuest()
    const door = (id: number, archetype = 'door') => ({ ...wire(id, archetype), x: 6.2, flags: SnapFlags.DoorLocked })
    const news = (): void => g.state({ huds: { 1: { cash: 0, weapon: 'fists', abilityCd: 0, bandages: 0, canister: false } } })
    news()
    g.snap(door(30))
    g.events({ type: 'pickStart', entityId: 30, byId: SELF, ticks: 60 })
    const channel = () => g.session.peekView().self?.playerCtl?.channel
    expect(channel()).toMatchObject({ kind: 'lockpick', targetId: 30, total: 60 })
    return { ...g, news, door, channel }
  }

  it('the stairs, in the same breath as the first picture from below: ids are handed out again', async () => {
    const g = await picking()
    g.goDown()
    g.snap(g.door(30, 'sporeNode'))
    expect(g.channel()).toBeUndefined()
    expect(createPickTracker().update(g.session.renderView()).ring).toBeUndefined()
  })

  it('a new run', async () => {
    const g = await picking()
    g.startRun(1)
    g.news()
    g.snap(g.door(30))
    expect(g.channel()).toBeUndefined()
  })

  it('somebody else\'s lock, begun or broken off, is not ours', async () => {
    const g = await picking()
    g.events({ type: 'pickCancel', entityId: 31, byId: 8, reason: 'moved' }, { type: 'doorToggle', entityId: 31, open: true }, { type: 'pickStart', entityId: 31, byId: 8, ticks: 200 })
    g.session.tick()
    expect(g.channel()).toMatchObject({ targetId: 30 })
  })

  it('the word that it is open, ahead of the sight of it: no lock to pick again in between', async () => {
    const g = await picking()
    const [tracker, words] = [createPickTracker(), [] as string[]]
    const frame = (): void => {
      g.session.tick()
      const v = g.session.renderView()
      const { ring, prompt } = tracker.update(v)
      words.push([computeTouchLabels(v).use, ring && 'ring', prompt?.text].filter(Boolean).join(' / '))
    }
    frame()
    g.events({ type: 'doorToggle', entityId: 30, open: true })
    frame()
    g.snap(g.door(30)) // sent before the word, and overtaken by it
    frame()
    g.snap({ ...g.door(30), flags: SnapFlags.DoorOpen })
    frame()
    expect(words).toEqual(['Picking… / ring', 'Picking… / ring', 'Picking… / ring', 'Close'])
  })

  it('the door blown out of its frame', async () => {
    const g = await picking()
    g.snap()
    for (let t = 0; t < 40; t++) g.session.tick()
    expect(g.channel()).toBeUndefined()
  })
})
