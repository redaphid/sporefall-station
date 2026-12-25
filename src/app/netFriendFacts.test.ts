// Two people at the same hatch. One reads the label aloud; the other's says the
// same, or they stand there arguing with a door.
//
// A real host and a real friend: the friend is stood beside everything on a real
// floor in turn, and their own phone's button, prompt and card are held against
// what the host's phone would have shown them there.

import { describe, expect, it } from 'vitest'
import { npcHp } from '../game/data/npcs'
import { makeEntity, type Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { walledRoom, worldFromRows } from '../game/testkit'
import { SnapFlags } from '../game/snapshot'
import { spawnObject } from '../game/systems/objects'
import { emptyInput } from '../game/types'
import { addEntity, createWorld, type World } from '../game/world'
import { computeTouchLabels } from '../input/touchLabels'
import { applyWireEntity } from '../net/protocol/messages'
import type { Transport, TransportEvent } from '../net/types'
import { createPickTracker } from '../render/pickModel'
import { buildInfoCard } from '../ui/inspectModel'
import { createSealHint } from '../ui/sealHintModel'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import type { RenderView } from './session'

const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r))
}
const input = { sample: emptyInput }

const pair = async (make: () => World) => {
  let toHost: (e: TransportEvent) => void = () => {}
  let toFriend: (e: TransportEvent) => void = () => {}
  const wire = { medium: 'online' as const, maxPacket: 65536, start: async () => {}, stop: async () => {} }
  const host = new NetHostSession(1, 'Host', input, {
    ...wire,
    role: 'host',
    sendPacket: async (_p, bytes) => toFriend({ type: 'data', peer: 'host', bytes: bytes.slice() }),
    on: (h) => ((toHost = h), () => {}),
    peers: () => ['friend'],
  } satisfies Transport, 'casual', undefined, make)
  const friend = new NetClientSession('Friend', input, {
    ...wire,
    role: 'client',
    sendPacket: async (_p, bytes) => toHost({ type: 'data', peer: 'friend', bytes: bytes.slice() }),
    on: (h) => ((toFriend = h), () => {}),
    peers: () => ['host'],
  } satisfies Transport)
  await host.start()
  await friend.start()
  toHost({ type: 'peerConnected', peer: 'friend' })
  toFriend({ type: 'peerConnected', peer: 'host' })
  await settle()
  host.beginGame()
  const play = async (ticks: number): Promise<void> => {
    for (let i = 0; i < ticks; i++) {
      host.tick()
      await settle()
      friend.tick()
    }
  }
  const { world } = host
  const avatar = world.entities.filter((e) => e.playerCtl)[1]
  /** The same moment as the host would show it to the friend. */
  const told = (): RenderView => ({ ...host.renderView(), self: avatar })
  const put = async (x: number, y: number): Promise<void> => {
    for (const e of world.entities) if (e.playerCtl) Object.assign(e, { pos: { x, y }, prevPos: { x, y } })
    await play(4)
  }
  await play(6)
  return { host, world, friend, avatar, play, put, told }
}

/** A floor with its creatures sent home: nobody bothers the friend reading. */
const quiet = (seed: number, floor: number) => async () => {
  const p = await pair(() => createWorld(seed, floor, 'casual', false))
  for (const e of p.world.entities) if (e.ai) e.ai.dormant = true
  return p
}

describe('what a friend`s phone says about the thing in front of them', () => {
  it('the USE button and the lock prompt: every door, machine and cabinet on three floors', async () => {
    const labels = new Set<string>()
    let prompts = 0
    for (const [seed, floor] of [[1, 1], [2, 2], [3, 3]]) {
      const { world, friend, put, told } = await quiet(seed, floor)()
      const things = world.entities.filter((e) => e.interact)
      const every = Math.ceil(things.length / 25)
      for (const t of things.filter((e, i) => i % every === 0 || e.door?.locked || e.door?.overgrown)) {
        await put(t.pos.x + 0.9, t.pos.y)
        const [mine, his] = [friend.peekView(), told()]
        const say = `${seed}/${floor}: ${t.archetype} ${t.id}`
        const { use, useEnabled } = computeTouchLabels(mine)
        expect({ use, useEnabled }, say).toEqual((({ use, useEnabled }) => ({ use, useEnabled }))(computeTouchLabels(his)))
        const [a, b] = [createPickTracker().update(mine).prompt, createPickTracker().update(his).prompt]
        expect(a?.text, say).toBe(b?.text)
        labels.add(use)
        if (a) prompts++
      }
    }
    expect(labels.size, [...labels].join(', ')).toBeGreaterThan(2)
    expect(prompts).toBeGreaterThan(0)
  }, 120_000)

  it('the card: nothing the host can name is an "unknown object"', async () => {
    for (const [seed, floor] of [[1, 1], [2, 2], [3, 3]]) {
      const { world, friend, put, told } = await quiet(seed, floor)()
      const seen = new Set<number>()
      for (const t of world.entities.filter((e) => e.pickup)) {
        if (seen.has(t.id)) continue
        await put(t.pos.x, t.pos.y - 3)
        const v = friend.peekView()
        const real = new Map(told().entities.map((e) => [e.id, e]))
        for (const e of v.entities) {
          const h = real.get(e.id)
          if (!h || seen.has(e.id)) continue
          seen.add(e.id)
          // One keycard to a floor, so a friend hears of it without its wing.
          const plain = { ...h, ...(h.pickup?.itemId.startsWith('keycard') && { pickup: { itemId: 'keycard', qty: 1 } }), ...(h.door && { door: { ...h.door, keyId: undefined } }) }
          const [mine, his] = [e, plain].map((x) => buildInfoCard(x, { selfId: v.self!.id }))
          const say = `${seed}/${floor}: ${e.archetype}`
          expect(mine.title, say).toBe(his.title)
          // The Alpha keeps its own counsel until it has made its entrance.
          if (e.archetype !== 'boss' || mine.hp) expect(mine.hp, say).toEqual(his.hp)
          if (!h.ai) expect(mine.tagline, say).toBe(his.tagline)
          const only = (label: string) => (c: typeof mine): string | undefined => c.rows.find((r) => r.label === label)?.value
          for (const label of ['Faction', 'Nature', 'Weapon', 'Item', 'Mod', 'Rarity', 'Door', 'Pick time', 'Dispenses', 'Interact', 'State'])
            expect(only(label)(mine), `${say}: ${label}`).toBe(only(label)(his))
        }
      }
      expect(seen.size).toBeGreaterThan(60)
    }
  }, 120_000)

  /** One sealed door in a hall, and the friend up against it. */
  const atTheSeal = (door: Partial<NonNullable<Entity['door']>>) =>
    pair(() => {
      const w = worldFromRows(walledRoom(16, 10), { seed: 5 })
      const e = makeEntity('door', 'door', 8.5, 5.5, 0.5)
      e.door = { open: false, locked: true, lockLevel: 1, ...door }
      e.interact = { verb: 'open', range: 1.3 }
      w.level.solid[5 * w.level.w + 8] = 1
      addEntity(w, e)
      return w
    })

  it('a sealed hatch: what opens it, on walking up to it, and never "pick it"', async () => {
    for (const [door, words] of [
      [{ sealKind: 'keycard', keyId: 'keycard' }, 'keycard'],
      [{ sealKind: 'power' }, 'Hack the generator'],
      [{ locked: false, overgrown: true }, 'Overgrown'],
    ] as const) {
      const { world, friend, put, told } = await atTheSeal(door)
      await put(7.65, 5.5)
      const hint = createSealHint((a) => a).update(friend.peekView())
      expect(hint ?? 'nothing at all').toContain(words)
      expect(hint).toBe(createSealHint((a) => a).update(told()))
      expect(createPickTracker().update(friend.peekView()).prompt).toBeUndefined()

      // Somebody cuts the power, burns the growth or brings the card.
      Object.assign(world.entities.find((e) => e.door)!.door!, { locked: false, overgrown: false, sealKind: undefined })
      await put(7.65, 5.5)
      expect(createSealHint((a) => a).update(friend.peekView())).toBeUndefined()
      expect(computeTouchLabels(friend.peekView()).use).toBe('Open')
    }
  })

  it('a plain lock can be picked, and an open door is only a door', async () => {
    const { world, friend, avatar, play, put } = await atTheSeal({ sealKind: 'pick' })
    await put(7.65, 5.5)
    expect(createSealHint((a) => a).update(friend.peekView())).toBeUndefined()
    expect(createPickTracker().update(friend.peekView()).prompt).toBeDefined()
    expect(computeTouchLabels(friend.peekView()).use).toBe('Unlock')
    const { door } = world.entities.find((e) => e.door)!
    Object.assign(door!, { open: true, locked: false })
    // Two people on one spot shoulder each other into the doorway, so one waits here.
    await put(3.5, 5.5)
    Object.assign(avatar, { pos: { x: 7.65, y: 5.5 }, prevPos: { x: 7.65, y: 5.5 } })
    await play(4)
    expect(createPickTracker().update(friend.peekView()).prompt).toBeUndefined()
    expect(computeTouchLabels(friend.peekView()).use).toBe('Close')
  })

  it('a friend holding a keycard is not told to go and find one', async () => {
    const { avatar, friend, put } = await atTheSeal({ sealKind: 'keycard', keyId: 'keycard.wing2' })
    avatar.loadout!.inventory.push({ itemId: 'keycard.wing2', qty: 1 })
    await put(7.65, 5.5)
    expect(createSealHint((a) => a).update(friend.peekView())).toBeUndefined()
  })

  it('ADVERSARIAL: a brute on its last legs, a machine run dry and a heap of scrip', async () => {
    const { world, friend, put, told } = await pair(() => worldFromRows(walledRoom(16, 10), { seed: 5 }))
    const add = (archetype: string, x: number): Entity => {
      const e = makeEntity('pickup', `pickup.${archetype}`, x, 7.5, 0.3)
      e.pickup = { itemId: archetype, qty: archetype === 'cash' ? 29 : 1 }
      return addEntity(world, e)
    }
    const brute = spawnNpc(world, 'brute', 12.5, 3.5)
    brute.speed = 0
    brute.ai!.dormant = true
    brute.health!.hp = 1
    const small = add('cash', 12.5)
    const huge = add('cash', 13.5)
    huge.pickup!.qty = 4000
    const fresh = spawnObject(world, 'vending', 4, 2)
    const dry = spawnObject(world, 'vending', 6, 2)
    dry.used = true
    await put(4.5, 4.5)
    const card = (id: number) => buildInfoCard(friend.peekView().entities.find((e) => e.id === id)!, {})
    const his = (id: number) => buildInfoCard(told().entities.find((e) => e.id === id)!, {})
    expect(card(brute.id).hp).toEqual(his(brute.id).hp)
    expect(card(small.id).rows).toEqual(his(small.id).rows)
    for (const m of [fresh, dry]) expect(card(m.id).rows).toEqual(his(m.id).rows)
    expect(card(dry.id).rows).toContainEqual({ label: 'State', value: 'Already used' })
    expect(card(huge.id).rows, 'more than fits: say no number rather than a wrong one').toEqual([{ label: 'Item', value: 'Scrip' }])
  })

  it('both phones count a creature`s hp out of the same number: 15% more for each floor down', () => {
    expect([1, 2, 3, 6].map((floor) => npcHp('mutant', floor))).toEqual([40, 46, 52, 70])
    expect(npcHp('crate', 1)).toBeUndefined()
  })

  it('a host on last week`s build says less, and never something false', () => {
    const heard = (archetype: string, flags = 0) => applyWireEntity(undefined, { id: 9, archetype, x: 5, y: 5, facing: 0, hpPct: 1, flags }, 3)
    expect(buildInfoCard(heard('pickup.cash')).rows).toEqual([{ label: 'Item', value: 'Scrip' }])
    expect(buildInfoCard(heard('vending')).rows).not.toContainEqual({ label: 'State', value: 'Already used' })
    const door = heard('door', SnapFlags.DoorLocked).door!
    expect([door.sealKind, door.overgrown]).toEqual([undefined, undefined])
  })
})
