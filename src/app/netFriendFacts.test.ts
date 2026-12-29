// Two people at the same hatch. One reads the label aloud; the other's says the
// same, or they stand there arguing with a door.
//
// A real host and a real friend: the friend is stood beside everything on a real
// floor in turn, and their own phone's button, prompt and card are held against
// what the host's phone would have shown them there.

import { describe, expect, it } from 'vitest'
import { npcHp, NPCS } from '../game/data/npcs'
import { makeEntity, type Entity, type WeaponMod } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { walledRoom, worldFromRows } from '../game/testkit'
import { floorCard, sealKeys } from '../game/sealKeys'
import { SnapFlags } from '../game/snapshot'
import { igniteCell } from '../game/systems/fire'
import { weaponStack } from '../game/systems/inventory'
import { nextFloor } from '../game/systems/missions'
import { spawnObject } from '../game/systems/objects'
import { seedSpore } from '../game/systems/spore'
import { emptyInput } from '../game/types'
import { addEntity, createWorld, type World } from '../game/world'
import { computeTouchLabels } from '../input/touchLabels'
import { applyWireEntity, ARCHETYPES } from '../net/protocol/messages'
import type { Transport, TransportEvent } from '../net/types'
import { createPickTracker } from '../render/pickModel'
import { buildInfoCard, cardCtx, KIND_LABEL } from '../ui/inspectModel'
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
          const [mine, his] = [e, h].map((x) => buildInfoCard(x, { selfId: v.self!.id }))
          const say = `${seed}/${floor}: ${e.archetype}`
          expect(mine.title, say).toBe(his.title)
          // The Alpha keeps its own counsel until it has made its entrance.
          if (e.archetype !== 'boss' || mine.hp) expect(mine.hp, say).toEqual(his.hp)
          if (!h.ai) expect(mine.tagline, say).toBe(his.tagline)
          const only = (label: string) => (c: typeof mine): string | undefined => c.rows.find((r) => r.label === label)?.value
          for (const label of ['Faction', 'Toward you', 'Nature', 'Weapon', 'Item', 'Mod', 'Rarity', 'Door', 'Pick time', 'Dispenses', 'Interact', 'State'])
            expect(only(label)(mine), `${say}: ${label}`).toBe(only(label)(his))
        }
      }
      expect(seen.size).toBeGreaterThan(60)
    }
  }, 120_000)

  /** One sealed door in a hall, and the friend up against it. */
  const lay = (w: World, itemId: string): Entity => {
    const card = makeEntity('pickup', `pickup.${itemId}`, 13.5, 2.5, 0.3)
    card.pickup = { itemId, qty: 1 }
    return addEntity(w, card)
  }
  const atTheSeal = (door: Partial<NonNullable<Entity['door']>>) =>
    pair(() => {
      const w = worldFromRows(walledRoom(16, 10), { seed: 5 })
      const e = makeEntity('door', 'door', 8.5, 5.5, 0.5)
      e.door = { open: false, locked: true, lockLevel: 1, ...door }
      e.interact = { verb: 'open', range: 1.3 }
      w.level.solid[5 * w.level.w + 8] = 1
      addEntity(w, e)
      // Its key, across the room, where the station would have left one.
      if (e.door.sealKind === 'power') spawnObject(w, 'generator', 13, 2).wing = e.door.wing
      if (e.door.sealKind === 'keycard') lay(w, e.door.keyId!)
      return w
    })

  it('a sealed hatch: what opens it, on walking up to it, and never "pick it"', async () => {
    for (const [door, words] of [
      [{ sealKind: 'keycard', keyId: 'keycard' }, 'keycard'],
      [{ sealKind: 'power' }, 'Hack or shoot the generator'],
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

  it('a key that went somewhere: the friend hears it from the host, in the same words', async () => {
    const CARD = { sealKind: 'keycard', keyId: 'keycard.wing2' } as const
    const key = (w: World): Entity => w.entities.find((e) => e.pickup)!
    for (const [door, lose, words] of [
      [CARD, (w: World) => void (key(w).dead = true), 'Sealed, and its wing 2 keycard is gone. Blast it with your Grenade special'],
      [CARD, (w: World, h: Entity) => {
        key(w).dead = true
        h.loadout!.inventory.push({ itemId: CARD.keyId, qty: 1 })
      }, 'Sealed. A teammate has the wing 2 keycard, or blast it with your Grenade special'],
    ] as const) {
      const { world, friend, put, play, told } = await atTheSeal(door)
      lose(world, world.entities.find((e) => e.playerCtl)!)
      await play(16) // the host's news goes out twice a second
      await put(7.65, 5.5)
      expect(createSealHint((a) => a).update(friend.peekView())).toBe(words)
      const { id } = world.entities.find((e) => e.door)!
      const card = (v: RenderView) => buildInfoCard(v.entities.find((e) => e.id === id)!, cardCtx(v), (a) => a).tagline
      expect(card(friend.peekView())).toBe(words)
      expect(card(told())).toBe(words)
    }
  })

  /** What the friend reads: walking up to the hatch, holding a finger on it, and on the card. */
  const reads = (v: RenderView): (string | undefined)[] => {
    const at = (find: (e: Entity) => unknown) => {
      const e = v.entities.find(find)
      return e && buildInfoCard(e, cardCtx(v), (a) => a)
    }
    const card = at((e) => e.pickup)
    return [createSealHint((a) => a).update(v), at((e) => e.door)?.tagline, card?.title, card?.tagline]
  }
  const LAB = 'keycard.wing2.essence_lab'

  it('which card it is: the hatch asks for the one that lies there, by name, on both phones', async () => {
    const { friend, put, play, told } = await atTheSeal({ sealKind: 'keycard', keyId: LAB })
    await play(16)
    await put(7.65, 5.5)
    const say = 'Sealed. Find the essence lab keycard, or blast it with your Grenade special'
    expect(reads(friend.peekView())).toEqual([say, say, 'Essence lab keycard', 'Opens the sealed hatch to the essence lab'])
    expect(reads(told())).toEqual(reads(friend.peekView()))
    // And the name stays on them, however many pictures come after.
    await play(90)
    expect(reads(friend.peekView()).slice(1)).toEqual([say, 'Essence lab keycard', 'Opens the sealed hatch to the essence lab'])
  })

  it('ADVERSARIAL: an older host names no card, and the friend reads what they always read', async () => {
    const { host, friend, put, play } = await atTheSeal({ sealKind: 'keycard', keyId: LAB })
    const h = host as unknown as { stateMsg: () => object }
    const real = h.stateMsg.bind(host)
    h.stateMsg = () => ({ ...real(), keycard: undefined })
    await play(16)
    await put(7.65, 5.5)
    const say = 'Sealed. Find the keycard, or blast it with your Grenade special'
    expect(reads(friend.peekView())).toEqual([say, say, 'Keycard', 'Opens a sealed hatch'])
  })

  it('ADVERSARIAL: two hatches, two cards, on a floor somebody drew: no name rather than a wrong one', async () => {
    const { world, friend, put, play } = await atTheSeal({ sealKind: 'keycard', keyId: LAB })
    lay(world, 'keycard.wing3.cryo')
    await play(90)
    await put(7.65, 5.5)
    expect(floorCard(world.entities)).toBeUndefined()
    // One was there alone for a moment, and was named. Neither may keep what is no longer sure.
    const say = 'Sealed. Find the keycard, or blast it with your Grenade special'
    expect(reads(friend.peekView()).slice(0, 2)).toEqual([say, say])
    expect(friend.peekView().entities.filter((e) => e.pickup).map((e) => e.pickup!.itemId)).toEqual(['keycard', 'keycard'])
  })

  it('ADVERSARIAL: the last floor`s card is still in the friend`s pocket, and this hatch wants another', async () => {
    const { world, avatar, friend, put, play } = await atTheSeal({ sealKind: 'keycard', keyId: LAB })
    avatar.loadout!.inventory.push({ itemId: 'keycard.wing0.cryo', qty: 1 })
    await play(16)
    await put(7.65, 5.5)
    expect(computeTouchLabels(friend.peekView()).use).toBe('Needs keycard')
    expect(createSealHint((a) => a).update(friend.peekView())).toBe('Sealed. Find the essence lab keycard, or blast it with your Grenade special')
    expect(world.entities.find((e) => e.door)!.door!.locked).toBe(true)
  })

  it('the last floor`s news is not read off this floor`s doors', async () => {
    const { world, friend, play } = await pair(() => createWorld(7, 1, 'casual', false))
    for (const e of world.entities) if (e.ai) e.ai.dormant = true
    const gone = (): unknown => friend.peekView().sealKeys
    const seal = makeEntity('door', 'door', 5.5, 5.5, 0.5)
    seal.door = { open: false, locked: true, lockLevel: 1, sealKind: 'keycard', keyId: 'keycard.wing99' }
    addEntity(world, seal)
    await play(16)
    expect(gone()).toEqual({ [seal.id]: 'gone' })
    const upstairs = friend.peekView().level
    nextFloor(world)
    let arrived = 0
    for (let t = 0; t < 40; t++) {
      await play(1)
      const v = friend.peekView()
      if (v.level === upstairs) continue
      arrived++
      expect(v.sealKeys).toEqual(sealKeys(world.entities))
    }
    expect(arrived, 'half a second passes before the news').toBeGreaterThan(20)
    expect(friend.peekView().floor).toBe(2)
  })

  it('ADVERSARIAL: one floor on, this hatch does not ask for the card from downstairs', async () => {
    const { world, friend, play, put } = await pair(() => createWorld(7, 1, 'casual', false))
    const below = makeEntity('door', 'door', 5.5, 5.5, 0.5)
    below.door = { open: false, locked: true, lockLevel: 1, sealKind: 'keycard', keyId: 'keycard.wing99' }
    addEntity(world, below)
    await play(16)
    nextFloor(world)
    const hatch = world.entities.find((e) => e.door?.sealKind === 'keycard')!
    expect(hatch.door!.keyId).toBe('keycard.wing12.company_infirmary')
    const asked = new Set<string | undefined>()
    for (let i = 0; i < 12; i++) {
      await put(hatch.pos.x, hatch.pos.y + 1)
      const mine = friend.peekView().entities.find((e) => e.id === hatch.id)
      if (mine?.door) asked.add(mine.door.keyId)
    }
    // For half a second it is "the keycard"; then the host has said which.
    expect([...asked]).toEqual([undefined, hatch.door!.keyId])
  })

  it('the objective stops saying "before it blooms" on both phones', async () => {
    const { world, friend, play, told } = await pair(() => worldFromRows(walledRoom(16, 10), { seed: 5 }))
    const node = spawnObject(world, 'sporeNode', 13, 7)
    const say = 'Burn back the Spore Node in the essence lab before it blooms'
    Object.assign(world.mission, { template: 'contain', targetEntityId: node.id, complete: false, bloomTick: world.tick + 40, description: say })
    await play(20)
    expect(friend.peekView().missionText).toBe(say)
    await play(40)
    expect(friend.peekView().missionText).toBe('Burn back the Spore Node in the essence lab. It has bloomed')
    expect(friend.peekView().missionText).toBe(told().missionText)
  })

  it('a plain lock can be picked, and an open door is only a door', async () => {
    const { world, friend, avatar, play, put } = await atTheSeal({ sealKind: 'pick' })
    await put(7.65, 5.5)
    expect(createSealHint((a) => a).update(friend.peekView())).toBeUndefined()
    expect(createPickTracker().update(friend.peekView()).prompt).toBeDefined()
    expect(computeTouchLabels(friend.peekView()).use).toBe('Pick lock')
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

  it('a gun that has been to the gunsmith: raiders` and teammates`, down to the last stack', async () => {
    const { world, friend, play, told } = await pair(() => worldFromRows(walledRoom(16, 10), { seed: 5 }))
    const [host] = world.entities.filter((e) => e.playerCtl)
    const raider = spawnNpc(world, 'drowner', 12.5, 3.5)
    raider.ai!.dormant = true
    const card = (view: RenderView, id: number) => buildInfoCard(view.entities.find((e) => e.id === id)!, cardCtx(view))
    const fitted = async (e: Entity, ...mods: WeaponMod[]) => {
      weaponStack(e)!.mods = mods
      await play(4)
      const [mine, his] = [friend.peekView(), told()].map((v) => card(v, e.id).rows.filter((r) => r.value.startsWith('×')))
      expect(mine).toHaveLength(mods.length)
      expect(mine).toEqual(his)
    }
    for (const e of [raider, host]) {
      await fitted(e, { id: 'explosive', stacks: 1 })
      await fitted(e, { id: 'explosive', stacks: 1 }, { id: 'frost', stacks: 2 })
      await fitted(e)
    }
  })

  it('what the host has in their pocket, before and after a good day', async () => {
    const { world, friend, play } = await pair(() => worldFromRows(walledRoom(16, 10), { seed: 5 }))
    const [host, me] = world.entities.filter((e) => e.playerCtl)
    const scrip = () => friend.peekView().entities.filter((e) => e.playerCtl).map((e) => [e.id, e.playerCtl!.cash])
    for (const [his, mine] of [[0, 0], [40, 7], [0, 7]]) {
      host.playerCtl!.cash = his
      me.playerCtl!.cash = mine
      await play(20) // the message with the money goes twice a second
      expect(scrip()).toEqual([[host.id, his], [me.id, mine]])
    }
  })

  it('a fire, and a cloud of spores: what it is, and to keep out of it', async () => {
    const { world, friend, play, told } = await pair(() => worldFromRows(walledRoom(16, 10), { seed: 5 }))
    const [fire, cloud] = [igniteCell(world, 12, 3)!, seedSpore(world, 12, 7, 60)!]
    await play(4)
    for (const [e, said] of [[fire, /Burning/], [cloud, /spores/]] as const)
      for (const view of [friend.peekView(), told()]) {
        const card = buildInfoCard(view.entities.find((x) => x.id === e.id)!, cardCtx(view))
        expect(card.tagline).toMatch(said)
        expect(card.tagline).toMatch(/stay clear/)
        // The host may say how much there is left to burn. Nobody recites the engine's notes.
        expect(card.rows.filter((r) => r.label !== 'Fuel')).toEqual([])
        expect(KIND_LABEL[card.kind]).toBe('Hazard')
      }
  })

  it('there is no such thing as an "Unknown object": everything a tap can reach has something to say for itself', () => {
    const heard = ARCHETYPES.map((archetype, i) => applyWireEntity(undefined, { id: i + 1, archetype, x: 5, y: 5, facing: 0, hpPct: 1, flags: 0 }, 3))
    // Shots cannot be tapped, and the retired are only names on a list.
    const reachable = heard.filter((e) => e.kind !== 'projectile' && !(e.kind === 'npc' && !NPCS[e.archetype]))
    expect(reachable.length).toBeGreaterThan(80)
    expect(reachable.filter((e) => buildInfoCard(e).tagline === 'Unknown object').map((e) => e.archetype)).toEqual([])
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
