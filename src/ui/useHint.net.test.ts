// The Use hint on a guest's phone. The wire says what sealed a hatch and whether
// a dispenser is sold out, but where everybody stands is always a little stale. So
// the guest's tag is held to one rule: it may shrug, it may not promise. Real host,
// real guest, real packets; the guest reads its tag, presses, and the host's own
// events are the judge.

import { describe, expect, it } from 'vitest'
import { coopRig, type CoopRigOptions } from '../app/earshotTestkit'
import { netGuest, wire } from '../app/netGuestTestkit'
import type { RenderView } from '../app/session'
import { keycardId } from '../game/data/items'
import { OBJECTS } from '../game/data/objects'
import { makeEntity, type Entity } from '../game/entity'
import { populateWorld, spawnNpc } from '../game/populate'
import { nextFloor, setupFloor } from '../game/systems/missions'
import { spawnObject } from '../game/systems/objects'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd, type SimEvent } from '../game/types'
import { addEntity, createWorld, type World } from '../game/world'
import { computeTouchLabels } from '../input/touchLabels'
import { applyWireEntity, toWireEntity } from '../net/protocol/messages'
import { createPickTracker, type PickUi } from '../render/pickModel'
import { createUseHint, type UseHint } from './useHintModel'

type Door = NonNullable<Entity['door']>
const door = (w: World, tx: number, ty: number, d: Partial<Door> = {}): Entity => {
  const e = makeEntity('door', 'door', tx + 0.5, ty + 0.5, 0.5)
  e.door = { open: false, locked: false, lockLevel: 0, ...d }
  e.interact = { verb: 'open', range: 1.3 }
  return addEntity(w, e)
}
const CARD = keycardId('wing1', 'essence lab')
const LAST_FLOORS_CARD = keycardId('wing0', 'cryo bay')
const LOCK: Partial<Door> = { locked: true, lockLevel: 2 }
const KEYCARD: Partial<Door> = { ...LOCK, sealKind: 'keycard', keyId: CARD, wing: 'wing1' }
const POWER: Partial<Door> = { ...LOCK, sealKind: 'power', wing: 'wing1' }
const GROWTH: Partial<Door> = { ...LOCK, overgrown: true, growthHp: 12 }

type Answer = Extract<SimEvent, { entityId: number }>
const ANSWERS = ['doorToggle', 'doorBlocked', 'pickStart', 'sealOpen', 'sealDenied', 'use']

/** A host by the far wall and a guest free to roam, in one furnished room. */
const duo = async (furnish: (w: World) => unknown, opts: CoopRigOptions = {}) => {
  let next: Partial<InputCmd> = {}
  const rig = await coopRig({
    makeWorld: (seed) => {
      const w = worldFromRows(walledRoom(14, 9), { seed, floor: 1, hostile: false })
      furnish(w)
      return w
    },
    // A tap waits for a tick the guest sends nothing on. One sampled on a send
    // tick also travels as a HELD button, and the host presses it again on every
    // tick until the next packet: a door opens and shuts (netClient.tick).
    guestInput: (session) => ({
      sample: () => {
        const taps = session().peekView().tick % 2 === 1 ? next : {}
        if (taps === next) next = {}
        return { ...emptyInput(), ...taps }
      },
    }),
    ...opts,
  })
  const w = rig.hostSession.world
  const hint: UseHint = createUseHint()
  const pick = createPickTracker()
  let out: ReturnType<UseHint['update']> = {}
  let view!: RenderView
  let lock: PickUi = {}
  rig.guest.readers.push((v) => {
    view = v
    out = hint.update(v)
    lock = pick.update({ ...v, events: v.events })
  })
  rig.hostSession.self.pos = { x: 1.5, y: 7.5 }
  const body = (): Entity => w.byId.get(rig.hostSession.peersBySlot.get(1)!.entityId!)!
  return {
    rig,
    w,
    body,
    tag: () => out.tag,
    intent: () => out.intent,
    lock: () => lock,
    button: () => computeTouchLabels(view, out.intent).use,
    wait: (frames = 60) => rig.play({ frames }),
    /** The host sets the guest down here, and the guest's phone catches up. */
    stand: async (x: number, y: number) => {
      body().pos = { x, y }
      body().prevPos = { x, y }
      await rig.play({ frames: 60 })
    },
    /** One tap of Use on the guest's phone, and what the host says it did. */
    press: async (frames = 30): Promise<Answer | undefined> => {
      const from = w.tick
      next = { interact: true }
      await rig.play({ frames })
      const said = rig.host.log.entries.filter((t) => t.tick > from).flatMap((t) => t.events)
      return said.find((e): e is Answer => ANSWERS.includes(e.type) && !(e.type === 'sealOpen' && e.via === 'node'))
    },
  }
}

const NEAR = [6.5, 5.6] as const

describe('what the guest is told, and what the host then does', () => {
  it.each<[string, (w: World) => unknown, string, Partial<Answer> | undefined, string | undefined]>([
    ['a shut door is a promise', (w) => door(w, 6, 4), 'Open', { type: 'doorToggle', open: true }, 'Close'],
    ['an open door is a promise', (w) => door(w, 6, 4, { open: true }), 'Close', { type: 'doorToggle', open: false }, 'Open'],
    ['a keycard hatch says so before anybody tries it', (w) => door(w, 6, 4, KEYCARD), 'Needs keycard', { type: 'sealDenied', sealKind: 'keycard' }, 'Needs keycard'],
    ['a power hatch too', (w) => door(w, 6, 4, POWER), 'Needs power cut', { type: 'sealDenied', sealKind: 'power' }, 'Needs power cut'],
    ['and an overgrown one', (w) => door(w, 6, 4, GROWTH), 'Overgrown', { type: 'sealDenied', sealKind: 'overgrown' }, 'Overgrown'],
    ['a dispenser pays once', (w) => spawnObject(w, 'vending', 6, 4), 'Take 10 scrip', { type: 'use' }, 'Empty'],
    ['and this one has', (w) => (spawnObject(w, 'vending', 6, 4).used = true), 'Empty', undefined, 'Empty'],
    ['a generator cuts one wing', (w) => (spawnObject(w, 'generator', 6, 4).wing = 'wing1'), 'Cut power', { type: 'use' }, 'Already cut'],
    ['a body in the doorway can be seen from here', (w) => (door(w, 6, 4, { open: true }), sleeper(w, 6.5, 4.5)), 'Blocked', { type: 'doorBlocked' }, 'Blocked'],
    ['a body leaning on the frame cannot be judged', (w) => (door(w, 6, 4, { open: true }), sleeper(w, 5.5, 4.5)), 'Try door', undefined, undefined],
  ])('%s', async (_name, furnish, before, happened, after) => {
    const g = await duo(furnish)
    await g.stand(...NEAR)
    expect(g.tag()?.text).toBe(before)
    expect(g.button()).toBe(before)
    expect(g.lock().prompt, 'the lock prompt is for locks').toBeUndefined()
    const did = await g.press()
    if (happened) expect(did).toMatchObject(happened)
    await g.wait()
    if (after || happened) expect(g.tag()?.text).toBe(after)
  })

  it('on the way through an open door the button is quiet, by the guest\u2019s own feet and nobody else\u2019s', async () => {
    let walk: Partial<InputCmd> = {}
    const g = await duo((w) => door(w, 6, 4, { open: true }), { guestInput: () => ({ sample: () => ({ ...emptyInput(), ...walk }) }) })
    await g.stand(6.5, 7)
    const [said, from] = [new Set<string>(), g.body().pos.y]
    walk = { moveY: -1 }
    for (let i = 0; i < 90 && g.body().pos.y > 2.6; i++) {
      await g.wait(1)
      said.add(g.button())
    }
    expect(from - g.body().pos.y, 'all the way through, on the host as well').toBeGreaterThan(4)
    expect([...said]).toEqual(['USE'])
    // Back to it, and there they stay. The host stands still by the wall all the while.
    walk = { moveY: 1 }
    while (g.body().pos.y < 3.3) await g.wait(1)
    walk = {}
    await g.wait(8)
    expect(g.button()).toBe('USE')
    await g.wait(60)
    expect(g.button()).toBe('Close')
    expect(g.tag()?.text).toBe('Close')
  })

  it('a plain lock has its own prompt, with its price, and then its own ring', async () => {
    const g = await duo((w) => door(w, 6, 4, LOCK))
    await g.stand(...NEAR)
    expect(g.button()).toBe('Pick lock')
    expect(g.lock().prompt?.text).toContain('Pick lock')
    expect(g.tag(), 'one sign to a lock').toBeUndefined()
    expect(await g.press()).toMatchObject({ type: 'pickStart' })
    expect(g.lock().ring).toBeDefined()
    expect(g.tag()).toBeUndefined()
    await g.stand(6.5, 7.5) // called away: the pick breaks
    await g.stand(...NEAR)
    expect(g.lock().prompt?.text).toContain('Pick lock')
  })

  it('a card in the pocket turns the refusal into an offer, and the host keeps it', async () => {
    const g = await duo((w) => door(w, 6, 4, KEYCARD))
    await g.stand(...NEAR)
    expect(g.tag()).toMatchObject({ text: 'Needs keycard', acts: false })
    g.body().loadout!.inventory.push({ itemId: CARD, qty: 1 })
    await g.wait()
    expect(g.tag()).toMatchObject({ text: 'Unlock', acts: true })
    expect(await g.press()).toMatchObject({ type: 'sealOpen' })
  })

  it('last floor`s card is not carried down, so a guest is never sold the wrong one', async () => {
    const g = await duo((w) => door(w, 6, 4, KEYCARD))
    g.body().loadout!.inventory.push({ itemId: LAST_FLOORS_CARD, qty: 1 })
    nextFloor(g.w)
    expect(g.body().loadout!.inventory.filter((s) => s.itemId.startsWith('keycard'))).toEqual([])
  })

  it('learns from the others: the host empties the machine, and the guest reads Empty', async () => {
    const g = await duo((w) => spawnObject(w, 'vending', 6, 4))
    await g.stand(...NEAR)
    expect(g.tag()?.text).toBe('Take 10 scrip')
    g.w.entities.find((e) => e.archetype === 'vending')!.used = true
    await g.wait()
    expect(g.tag()).toMatchObject({ text: 'Empty', acts: false })
  })

  it('a friend who arrives after the machine ran dry is told so', async () => {
    const g = await duo((w) => (spawnObject(w, 'vending', 6, 4).used = true), { late: true })
    await g.wait(30)
    await g.rig.join()
    await g.stand(...NEAR)
    expect(g.tag()).toMatchObject({ text: 'Empty', acts: false })
  })
})

/** Somebody who will not move, whatever happens. */
function sleeper(w: World, x: number, y: number): Entity {
  const npc = spawnNpc(w, 'mutant', x, y)
  npc.status = { stun: 1e6, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
  npc.speed = 0
  return npc
}

/** What the host's answer makes of each word a guest can be sure of. */
const KEPT: Record<string, (did: Answer | undefined) => boolean> = {
  Open: (d) => d?.type === 'doorToggle' && d.open,
  Close: (d) => d?.type === 'doorToggle' && !d.open,
  'Pick lock': (d) => d?.type === 'pickStart',
  Unlock: (d) => d?.type === 'sealOpen',
}

describe('between two things, the guest points at the one the host will pick', () => {
  const reset = (w: World): void => {
    for (const e of w.entities) if (e.door && !e.door.locked) e.door.open = false
  }
  it.each<[string, (w: World) => unknown]>([
    ['a door and a sealed hatch', (w) => (door(w, 5, 4), door(w, 7, 4, KEYCARD))],
    ['the hatch first, then the door', (w) => (door(w, 7, 4, POWER), door(w, 5, 4))],
    ['two doors and a dispenser', (w) => (door(w, 7, 4), spawnObject(w, 'vending', 5, 4), door(w, 6, 5))],
  ])('%s, along the whole line between them and at the exact middle', async (_name, furnish) => {
    const g = await duo(furnish)
    let promised = 0
    for (const x of [5.6, 6, 6.3, 6.46, 6.484375, 6.49, 6.5, 6.51, 6.515625, 6.53, 6.7, 7, 7.4]) {
      reset(g.w)
      await g.stand(x, 5.4)
      const { x: hx, y: hy } = g.body().pos
      const intent = g.intent()
      const did = await g.press(24)
      if (!intent || intent.kind === 'inert') continue
      const where = `guest set down at ${x}, host has it at ${hx},${hy}: "${intent.label}" on #${intent.target.id}, got ${JSON.stringify(did)}`
      if (did) expect(did.entityId, where).toBe(intent.target.id)
      if (intent.kind !== 'does') continue
      promised++
      expect(KEPT[intent.label](did), where).toBe(true)
    }
    expect(promised).toBeGreaterThan(2)
  }, 30_000)

  it('shoved on the host, and still sliding there on its own phone, the guest does not name the thing it left behind', async () => {
    const g = await duo((w) => (door(w, 5, 4), door(w, 7, 4, KEYCARD)))
    await g.stand(5.9, 5.4)
    expect(g.tag()?.text).toBe('Open')
    for (const p of [g.body().pos, g.body().prevPos]) p.x = 6.7
    const drawn = (): number => g.rig.guestSession.peekView().self!.pos.x
    const before = drawn()
    while (drawn() === before) await g.wait(1)
    let sliding = 0
    for (; drawn() < 6.5; sliding++) {
      expect(g.tag(), `drawn at ${drawn()}`).toBeUndefined()
      expect(g.intent()?.kind).toBe('inert')
      await g.wait(1)
    }
    expect(sliding).toBeGreaterThan(1)
    await g.wait()
    expect(g.tag()?.text).toBe('Needs keycard')
    expect(await g.press()).toMatchObject({ type: 'sealDenied' })
  })
})

describe('the floor changes under the tag', () => {
  it('a new floor deals the ids again, and a sealed #12 is somebody else`s door', async () => {
    const g = await netGuest()
    const hint = createUseHint()
    // Its own body and a hatch, one tile apart.
    const hatch = (d: Partial<Door>) => {
      const e = Object.assign(makeEntity('door', 'door', 5, 4), { door: { open: false, locked: true, lockLevel: 2, ...d } })
      return { ...wire(12, 'door', 2 / 255), x: 5, y: 4, flags: toWireEntity(e, 0).flags }
    }
    const read = (): string | undefined => {
      let label: string | undefined
      for (let i = 0; i < 12; i++) {
        g.session.tick()
        label = hint.update(g.session.renderView()).intent?.label
      }
      return label
    }
    g.snap(hatch({ sealKind: 'power' }))
    expect(read()).toBe('Needs power cut')
    g.goDown()
    g.snap(hatch({ sealKind: 'keycard' }))
    expect(read()).toBe('Needs keycard')
    g.startRun(1)
    g.snap(hatch({}))
    expect(read()).toBe('Pick lock')
    g.snap(hatch({ locked: false }))
    expect(read()).toBe('Open')
  })
})

describe('a guest can reach exactly what the host can', () => {
  it('every body on a floor crosses the wire with the reach it left with', () => {
    let usable = 0
    for (const [seed, floor] of [[3, 1], [7, 3], [42, 5], [1204, 6]]) {
      const w = createWorld(seed, floor)
      populateWorld(w)
      setupFloor(w)
      for (const e of w.entities) {
        const there = applyWireEntity(undefined, toWireEntity(e, 0), 0)
        expect(there.interact, `${e.archetype} on seed ${seed} floor ${floor}`).toEqual(e.interact)
        if (e.interact) usable++
        // The one thing about a machine a guest is not told, so floors keep it simple.
        if (OBJECTS[e.archetype]?.hackable) expect(e.wing, `${e.archetype} on seed ${seed} floor ${floor}`).toBeDefined()
      }
    }
    expect(usable).toBeGreaterThan(40)
  })
})
