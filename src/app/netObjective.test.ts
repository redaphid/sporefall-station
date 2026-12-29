// @vitest-environment happy-dom
//
// "Follow me, I know where it is" only works if you both do. A crew that has
// split up is told what to fetch, and each of them is shown where.
//
// A real host, a real friend at the far end of the floor, and the objective
// rows and arrow on the friend's own screen.

import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { addEntity, createWorld, type World } from '../game/world'
import type { Transport, TransportEvent } from '../net/types'
import { bossBar, latchBossId } from '../ui/bossModel'
import { missionObjectives, resolveLink } from '../ui/missionModel'
import { NetClientSession } from './netClient'
import { NetHostSession, ONLINE_ENTITY_CAP } from './netHost'

const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r))
}
const input = { sample: emptyInput }

/** A host and one friend, in the run together. */
const pair = async (make: () => World) => {
  let toHost: (e: TransportEvent) => void = () => {}
  let toFriend: (e: TransportEvent) => void = () => {}
  const wire = { medium: 'online' as const, maxPacket: 65536, start: async () => {}, stop: async () => {} }
  const hostSide: Transport = {
    ...wire,
    role: 'host',
    sendPacket: async (_p, bytes) => toFriend({ type: 'data', peer: 'host', bytes: bytes.slice() }),
    on: (h) => ((toHost = h), () => {}),
    peers: () => ['friend'],
  }
  const friendSide: Transport = {
    ...wire,
    role: 'client',
    sendPacket: async (_p, bytes) => toHost({ type: 'data', peer: 'friend', bytes: bytes.slice() }),
    on: (h) => ((toFriend = h), () => {}),
    peers: () => ['host'],
  }
  const host = new NetHostSession(1, 'Host', input, hostSide, 'casual', undefined, make)
  const friend = new NetClientSession('Friend', input, friendSide)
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
  await play(16)
  const { world } = host
  const avatar = world.entities.filter((e) => e.playerCtl)[1]
  /** Where the friend's screen says the objective is. */
  const pointedAt = (): { x: number; y: number } | undefined => {
    const v = friend.renderView()
    const link = missionObjectives({ ...v, exit: v.level.exit }).find((o) => o.key === 'mission')?.link
    return link && resolveLink(link, v.entities)
  }
  const put = (e: Entity, x: number, y: number): void => {
    e.pos = { x, y }
    e.prevPos = { x, y }
  }
  return { host, world, friend, avatar, play, pointedAt, put }
}

describe('where the objective is, on a friend`s phone', () => {
  it('is known from the first step, on every kind of floor', async () => {
    let far = 0
    for (const [seed, floor] of [[1, 1], [2, 2], [3, 3], [5, 4], [7, 5], [11, 2]]) {
      const { world, avatar, pointedAt } = await pair(() => createWorld(seed, floor))
      const target = world.byId.get(world.mission.targetEntityId!)!
      if (Math.max(Math.abs(target.pos.x - avatar.pos.x), Math.abs(target.pos.y - avatar.pos.y)) > 14) far++
      const at = pointedAt()
      expect(at, `seed ${seed} floor ${floor}: ${world.mission.template}`).toBeDefined()
      expect(Math.hypot(at!.x - target.pos.x, at!.y - target.pos.y)).toBeLessThan(0.5)
    }
    expect(far, 'objectives out of sight of the hatch').toBeGreaterThan(3)
  }, 60_000)

  /** A long hall: the friend at one end, the mark at the other. */
  const hall = async () => {
    const p = await pair(() => {
      const w = worldFromRows(walledRoom(60, 12), { seed: 5 })
      const mark = spawnNpc(w, 'boss', 55.5, 6.5)
      mark.speed = 0
      w.mission = { ...w.mission, template: 'assassinate', description: 'Kill the Alpha', complete: false, targetEntityId: mark.id }
      return w
    })
    const mark = p.world.byId.get(p.world.mission.targetEntityId!)!
    for (const e of p.world.entities) if (e.playerCtl) p.put(e, 3.5, 5.5)
    await p.play(6)
    return { ...p, mark }
  }

  it('follows a target that moves, however far off', async () => {
    const { play, pointedAt, put, mark } = await hall()
    expect(pointedAt()!.x).toBeCloseTo(55.5, 0)
    put(mark, 40.5, 3.5)
    await play(30)
    expect(pointedAt()!.x).toBeCloseTo(40.5, 0)
    expect(pointedAt()!.y).toBeCloseTo(3.5, 0)
  })

  it('is given up when the target dies', async () => {
    const { play, pointedAt, mark, friend } = await hall()
    mark.dead = true
    await play(20)
    expect(pointedAt()).toBeUndefined()
    expect(friend.renderView().missionComplete).toBe(true)
  })

  it('ADVERSARIAL: a far-off Alpha is pointed at, not announced: no health bar before anyone has met it', async () => {
    const { friend, mark, world } = await hall()
    const v = friend.renderView()
    expect(world.mission.bossRevealed).toBeFalsy()
    expect(v.entities.find((e) => e.id === mark.id)).toBeDefined()
    expect(bossBar(v, latchBossId(undefined, v.events), 'x')).toBeNull()
  })

  it('ADVERSARIAL: is sent once, and first, when the room is too full to send everything', async () => {
    const { host, world, friend, play, pointedAt, put, mark } = await hall()
    for (const p of host.peersBySlot.values()) p.kept = undefined // a phone from before there was a book
    for (let i = 0; i < 180; i++) addEntity(world, makeEntity('interactable', 'crate', 2.5 + (i % 9), 1.5 + (i % 9), 0.4))
    await play(6)
    expect(pointedAt()!.x).toBeCloseTo(55.5, 0)
    const ids = (): number[] => friend.renderView().entities.map((e) => e.id)
    expect(ids().length).toBe(ONLINE_ENTITY_CAP)
    put(mark, 3.5, 5.5) // now nearest of all, as well as wanted
    await play(6)
    expect(ids().filter((id) => id === mark.id)).toHaveLength(1)
    expect(ids().length).toBe(ONLINE_ENTITY_CAP)
  })

  it('ADVERSARIAL: nobody else comes along: every other body the friend has is near', async () => {
    const { world, friend, avatar, mark, play } = await hall()
    for (const x of [30.5, 40.5, 50.5]) spawnNpc(world, 'mutant', x, 2.5).speed = 0
    await play(6)
    const far = friend.renderView().entities.filter((e) => !e.playerCtl && Math.abs(e.pos.x - avatar.pos.x) > 24)
    expect(far.map((e) => e.id)).toEqual([mark.id])
  })
})
