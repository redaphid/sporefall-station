// Nobody on deck nine went to bed. By one in the morning the four of them had fired so many
// rivets that the numbers no longer fit on a badge.
//
// Real sessions over the relay's own planner, and a world that has been up for hours. The
// host's numbers and the friends' are not the same any more, so who is who goes by where
// they stand.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeEntity, type Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import { addEntity } from '../game/world'
import { decodeSnapshot } from '../net/protocol/messages'
import { Hub } from '../net/transport/testRelay'
import { MsgType } from '../net/types'
import { WsTransport } from '../net/transport/wsTransport'
import { buildInfoCard, cardCtx } from '../ui/inspectModel'
import { LAST_BADGE } from './badges'
import type { Ticket } from './keptPlace'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

const open: (() => void)[] = []
beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  for (const end of open.splice(0)) end()
  vi.useRealTimers()
})

/** Odile's station with Bram and Cleo in it, and `made` things numbered already. */
const lateNight = async (made: number) => {
  let clock = 0
  const hub = new Hub(20)
  const dial = (role: 'host' | 'client') => {
    const line = new WsTransport(role, 'LATE', 'ws://relay/ws', hub.connect)
    open.push(() => void line.stop())
    return line
  }
  const feet: InputCmd = emptyInput()
  const still = { sample: () => emptyInput() }
  const makeHost = () => new NetHostSession(7, 'Odile', still, dial('host'), 'casual', () => clock, (seed, mode) => worldFromRows(walledRoom(40, 12), { seed, mode, hostile: false }))
  const night = { host: makeHost() }
  const crew: NetClientSession[] = []
  const tickets = new Map<string, Ticket | undefined>()
  const run = async (seconds: number): Promise<void> => {
    for (let t = 0; t < seconds * 30; t++) {
      clock += 1000 / 30
      night.host.tick()
      for (const f of crew) f.tick()
      await vi.advanceTimersByTimeAsync(t % 3 === 0 ? 34 : 33)
    }
  }
  const board = async (name: string, ticket?: Ticket): Promise<NetClientSession> => {
    const friend = new NetClientSession(name, name === 'Bram' ? { sample: () => ({ ...feet }) } : still, dial('client'), () => clock, {
      ticket,
      keep: (k) => void tickets.set(name, k),
      forget: () => void tickets.delete(name),
    })
    crew.push(friend)
    void friend.start()
    await run(1)
    return friend
  }
  void night.host.start()
  await vi.advanceTimersByTimeAsync(500)
  const bram = await board('Bram')
  const cleo = await board('Cleo')
  night.host.beginGame()
  await run(1)
  const bodyOf = (slot: number): Entity => night.host.world.entities.find((e) => e.playerCtl?.playerId === slot)!
  const wears = bodyOf(1).id
  night.host.world.nextId = made
  /** Crates in rows by the door, from this row on. */
  const crates = (n: number, row = 2): Entity[] =>
    Array.from({ length: n }, (_, i) => addEntity(night.host.world, makeEntity('interactable', 'crate', 2.5 + (i % 18), row + 0.5 + Math.floor(i / 18), 0.3)))
  return Object.assign(night, { bram, cleo, crew, tickets, run, board, feet, bodyOf, wears, crates, makeHost })
}
type Night = Awaited<ReturnType<typeof lateNight>>

const seenBy = (friend: NetClientSession) => friend.renderView().entities.filter((e) => !e.dead)
const near = (a: Entity, b: Entity) => Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y) < 0.3
/** On this friend's phone, whoever stands where that one does. */
const same = (friend: NetClientSession, e: Entity): Entity => {
  const there = seenBy(friend).filter((o) => o.archetype === e.archetype && near(o, e))
  expect(there.length, `${e.archetype} at ${e.pos.x.toFixed(1)},${e.pos.y.toFixed(1)}`).toBe(1)
  return there[0]
}
/** The hall and the phone show the same, one for one. */
const expectAlike = (night: Night, friend = night.bram): void => {
  const hall = night.host.world.entities.filter((e) => !e.dead)
  expect(new Set(hall.map((e) => same(friend, e).id)).size).toBe(hall.length)
  expect(seenBy(friend).length).toBe(hall.length)
}

describe('the badges go round', () => {
  it('and Bram sees everything, where it is', async () => {
    const night = await lateNight(LAST_BADGE - 20)
    const all = night.crates(60)
    expect(all.at(-1)!.id).toBeGreaterThan(LAST_BADGE) // nothing on the station goes round
    await night.run(1)
    expectAlike(night)
  })

  it('no crate is taken for Bram, and he walks on in his own shoes', async () => {
    // In two bytes, one of these has his number.
    const night = await lateNight(LAST_BADGE + 1)
    const { bram, run, feet, bodyOf, wears, crates } = night
    crates(wears + 20)
    await run(1)
    const from = bodyOf(1).pos.x
    feet.moveX = 1
    await run(1)
    feet.moveX = 0
    await run(0.5)
    const { self, entities } = bram.renderView()
    expect(self?.playerCtl?.playerId).toBe(1)
    expect(bodyOf(1).pos.x).toBeGreaterThan(from + 1)
    expect(self!.pos.x).toBeCloseTo(bodyOf(1).pos.x, 0)
    expect(entities.filter((e) => e.playerCtl).length).toBe(3)
    expectAlike(night)
  })

  it('the book still adds up', async () => {
    const night = await lateNight(LAST_BADGE - 5)
    const all = night.crates(30)
    await night.run(2)
    const peer = night.host.peersBySlot.get(1)!
    expect(peer.told.size).toBe(3) // the crew. He has the rest written down
    const queue = vi.spyOn(peer.queue, 'queueSnapshot')
    all[3].dead = true
    all[20].dead = true
    all[25].pos.y += 5
    await night.run(2)
    expect(peer.kept!.closed).toBe(false)
    expect([...peer.kept!.ids()].length).toBe(28)
    const struckOut = queue.mock.calls.map(([bytes]) => decodeSnapshot(bytes)!).filter((s) => s.kept!.gone.length > 0)
    expect(struckOut.length).toBeGreaterThan(0)
    for (const { kept, entities } of struckOut) expect(entities.filter((e) => kept!.gone.includes(e.id))).toEqual([])
    expectAlike(night)
  })

  it('a locker is broken open, and what falls out has its number: he sees what fell out', async () => {
    const night = await lateNight(500)
    const { host, bram, run } = night
    const locker = night.crates(18, 7)[17] // out of everybody's reach
    await run(1)
    expect(same(bram, locker).kind).toBe('interactable')
    locker.dead = true
    host.world.nextId = locker.id + LAST_BADGE
    const { x, y } = locker.pos
    const tin = makeEntity('pickup', 'pickup.grenade', x, y, 0.3)
    tin.pickup = { itemId: 'grenade', qty: 2 }
    addEntity(host.world, tin)
    await run(1)
    expect(same(bram, tin).id).toBe(locker.id)
    expect(same(bram, tin)).toMatchObject({ kind: 'pickup', pickup: { itemId: 'grenade' } })
    expect(same(bram, tin).interact).toBeUndefined()
    expectAlike(night)
  })

  it('somebody falls, and the scrip on the floor has their number: it has no gun', async () => {
    const night = await lateNight(500)
    const { host, bram, run } = night
    const fallen = spawnNpc(host.world, 'mutant', 12.5, 7.5)
    delete fallen.ai
    fallen.combat!.weapon = 'scatterFunnel'
    await run(1)
    expect(same(bram, fallen).combat?.weapon).toBe('scatterFunnel')
    fallen.dead = true
    host.world.nextId = fallen.id + LAST_BADGE
    const scrip = makeEntity('pickup', 'pickup.cash', 12.5, 7.5, 0.3)
    scrip.pickup = { itemId: 'cash', qty: 7 }
    addEntity(host.world, scrip)
    await run(1)
    const seen = same(bram, scrip)
    expect(seen.id).toBe(fallen.id)
    expect(seen.combat).toBeUndefined()
    expect(buildInfoCard(seen, cardCtx(bram.renderView())).rows).toEqual(buildInfoCard(scrip, cardCtx(host.renderView())).rows)
    // Until somebody else gets it, who came with a gun of their own.
    scrip.dead = true
    host.world.nextId = scrip.id + LAST_BADGE
    const next = spawnNpc(host.world, 'mutant', 12.5, 7.5)
    delete next.ai
    await run(1)
    expect(same(bram, next).id).toBe(fallen.id)
    expect(same(bram, next).combat?.weapon).toBe(next.combat!.weapon)
  })

  it('the hatch says who has its card, and says so of itself', async () => {
    const night = await lateNight(LAST_BADGE + 300)
    const { host, bram, run, bodyOf } = night
    const hatch = addEntity(host.world, makeEntity('door', 'door', 12.5, 5.5, 0.5))
    hatch.door = { open: false, locked: true, lockLevel: 2, sealKind: 'keycard', keyId: 'keycard.pump' }
    const card = makeEntity('pickup', 'pickup.keycard.pump', 20.5, 5.5, 0.3)
    card.pickup = { itemId: 'keycard.pump', qty: 1 }
    addEntity(host.world, card)
    const reads = () => {
      const [mine, theirs] = [buildInfoCard(same(bram, hatch), cardCtx(bram.renderView())), buildInfoCard(hatch, cardCtx({ ...host.renderView(), self: bodyOf(1) }))]
      expect(mine.tagline).toBe(theirs.tagline)
      return mine.tagline
    }
    await run(1)
    expect(hatch.id).toBeGreaterThan(LAST_BADGE)
    expect(reads()).toMatch(/^Sealed\. Find /)
    card.dead = true
    bodyOf(2).loadout!.inventory.push({ itemId: 'keycard.pump', qty: 1 })
    await run(1)
    expect(reads()).toMatch(/^Sealed\. A teammate has the pump keycard/)
    bodyOf(2).loadout!.inventory.pop()
    await run(1)
    expect(reads()).toMatch(/keycard is gone/)
  })

  it('somebody steps out from behind it, with its number: he was never where the locker stood', async () => {
    const night = await lateNight(500)
    const { host, bram, run } = night
    const locker = addEntity(host.world, makeEntity('interactable', 'locker', 12.5, 7.5, 0.3))
    await run(1)
    locker.dead = true
    host.world.nextId = locker.id + LAST_BADGE
    const stranger = spawnNpc(host.world, 'mutant', 13.5, 7.5)
    delete stranger.ai
    const at = new Set<number>()
    for (let i = 0; i < 20; i++) {
      await run(1 / 30)
      const seen = seenBy(bram).find((e) => e.archetype === 'mutant')
      if (seen) at.add(Math.round(seen.pos.x * 10) / 10)
    }
    expect(same(bram, stranger).id).toBe(locker.id)
    expect([...at]).toEqual([13.5])
  })

  it('the news is of whom it was about, and the arrow points at the prize', async () => {
    const night = await lateNight(LAST_BADGE - 1)
    const { host, bram, run } = night
    const [, , hurt, prize] = [6, 9, 12, 15].map((x) => spawnNpc(host.world, 'mutant', x + 0.5, 6.5))
    for (const e of host.world.entities) if (e.ai) delete e.ai
    hurt.combat!.weapon = 'scatterFunnel'
    host.world.mission.targetEntityId = prize.id
    expect(hurt.id).toBeGreaterThan(LAST_BADGE)
    await run(1)
    const heard: number[] = []
    // Odile steps up to it, and shoots.
    Object.assign(night.bodyOf(0), { pos: { x: hurt.pos.x + 1.4, y: hurt.pos.y }, prevPos: { x: hurt.pos.x + 1.4, y: hurt.pos.y } })
    let rounds = 1
    host.onTickInputs = (inputs) => void inputs.set(0, { ...emptyInput(), attack: rounds-- > 0, aimX: -1 })
    for (let i = 0; i < 45; i++) {
      await run(1 / 30)
      for (const ev of bram.renderView().events) if (ev.type === 'hit') heard.push(ev.targetId)
    }
    expect(new Set(heard)).toEqual(new Set([same(bram, hurt).id]))
    expect(same(bram, hurt).combat?.weapon).toBe('scatterFunnel')
    expect(bram.renderView().missionTargetId).toBe(same(bram, prize).id)
  })

  it('no letter has a long number in it, whatever it is about', async () => {
    // Millions, so that no clock, purse or stick of dynamite is taken for somebody.
    const night = await lateNight(7_000_000)
    const { host, run, bodyOf } = night
    const said = new Map<number, string>()
    const aboard = new Set<number>()
    // Every friend's letters are opened, and passed on.
    const post = NetClientSession.prototype as unknown as { onMessage(bytes: Uint8Array): void }
    const read = post.onMessage
    const opened = vi.spyOn(post, 'onMessage').mockImplementation(function (this: NetClientSession, bytes) {
      if (bytes[0] !== MsgType.Snapshot) said.set(bytes[0], `${said.get(bytes[0]) ?? ''} ${new TextDecoder().decode(bytes.subarray(1))}`)
      read.call(this, bytes)
    })
    open.push(() => opened.mockRestore())
    const look = async (s: number) => {
      for (let i = 0; i < s * 10; i++) {
        await run(0.1)
        for (const e of host.world.entities) if (e.id > LAST_BADGE) aboard.add(e.id)
      }
    }
    // All there is to say at once: a goal, a fight, a lockdown, a fallen friend, one who
    // comes late, one who goes, the next floor, and how it ended.
    const [prize] = [9, 12, 15].map((x) => spawnNpc(host.world, 'mutant', x + 0.5, 6.5))
    host.world.mission.targetEntityId = prize.id
    const hatch = addEntity(host.world, makeEntity('door', 'door', 30.5, 0.5, 0.5))
    hatch.door = { open: false, locked: true, lockLevel: 2, sealKind: 'keycard', keyId: 'keycard.pump' } // and no such card
    host.world.hostile = true
    host.world.alarm = 3
    host.world.mission.lockdownTick = host.world.tick
    host.world.mission.bloomTick = host.world.tick + 900
    host.onTickInputs = (inputs) => void inputs.set(0, { ...emptyInput(), attack: true, aimX: 1 })
    Object.assign(bodyOf(0), { pos: { x: 6, y: 6.5 } })
    await look(4)
    void night.board('Tam')
    bodyOf(2).playerCtl!.downed = { bleed: 20 } as never
    await look(3)
    void (night.cleo as unknown as { transport: WsTransport }).transport.stop()
    await look(4)
    host.world.gameOver = true
    await look(1)
    expect(aboard.size).toBeGreaterThan(10)
    expect([...said.keys()].sort()).toEqual(expect.arrayContaining([MsgType.State, MsgType.Events, MsgType.Go, MsgType.Inventory].sort()))
    for (const [kind, words] of said) for (const [figure] of words.matchAll(/\d+/g)) expect(aboard.has(Number(figure)), `letter ${kind} speaks of ${figure}`).toBe(false)
  })

  it('Tam comes at one in the morning, and is who he is', async () => {
    const night = await lateNight(LAST_BADGE + 40)
    night.crates(5)
    const tam = await night.board('Tam')
    await night.run(1)
    expect(night.bodyOf(3).id).toBeGreaterThan(LAST_BADGE)
    expect(tam.renderView().self?.playerCtl?.playerId).toBe(3)
    expect(near(tam.renderView().self!, night.bodyOf(3))).toBe(true)
    // The box goes round once more, and past what he was given.
    night.host.world.nextId = night.bodyOf(3).id + LAST_BADGE - 3
    night.crates(8, 5)
    await night.run(1)
    expect(tam.renderView().self?.playerCtl?.playerId).toBe(3)
    expectAlike(night, tam)
  })

  it('"Run it back" begins with an empty box', async () => {
    const night = await lateNight(LAST_BADGE + 1)
    night.crates(30)
    await night.run(1)
    night.host.restart(8)
    await night.run(1)
    expect(night.host.world.nextId).toBeLessThan(100)
    // The night before, somebody with the first of the long numbers was sent half way round.
    night.host.world.nextId = Math.floor(LAST_BADGE / 2) - 8
    night.crates(30)
    night.host.world.nextId = LAST_BADGE + 1
    night.crates(30, 5)
    await night.run(1)
    expectAlike(night)
    expect(night.bram.renderView().self?.id).toBe(night.bodyOf(1).id)
  })
})

describe('Bram died at eleven', () => {
  /** The next crate has his number, as far as two bytes go. */
  const his = async () => {
    const night = await lateNight(500)
    night.bodyOf(1).dead = true
    await night.run(1)
    night.host.world.nextId = LAST_BADGE + night.wears
    const [crate] = night.crates(1)
    await night.run(1)
    return { ...night, night, crate }
  }

  it('and is a watcher still, not a crate', async () => {
    const { bram, cleo, crate, wears } = await his()
    const { self } = bram.renderView()
    expect(self).toMatchObject({ id: wears, kind: 'player', dead: true })
    expect(same(bram, crate).id).not.toBe(wears)
    expect(cleo.renderView().self?.playerCtl?.playerId).toBe(2)
  })

  it('and looks over the shoulder of Cleo', async () => {
    const { host, bram, bodyOf, run } = await his()
    const far = addEntity(host.world, makeEntity('interactable', 'locker', 37.5, 8.5, 0.3))
    Object.assign(bodyOf(2), { pos: { x: 35.5, y: 8.5 }, prevPos: { x: 35.5, y: 8.5 } })
    bram.watch(2)
    await run(1)
    same(bram, far)
  })

  it('opens the app again: a new body, and it is his', async () => {
    const { bram, run, board, tickets, crew, bodyOf } = await his()
    const ticket = tickets.get('Bram')
    void (bram as unknown as { transport: WsTransport }).transport.stop()
    crew.splice(0, 1)
    await run(1)
    const again = await board('Bram', ticket)
    await run(1)
    const { self } = again.renderView()
    expect(self?.archetype).toBe('player')
    expect(near(self!, bodyOf(self!.playerCtl!.playerId))).toBe(true)
  })
})

describe('a log from before there were badges', () => {
  it('opens as it was written, and everybody is told right', async () => {
    const night = await lateNight(LAST_BADGE - 2)
    const { host, crew, tickets, run, board, crates, bodyOf } = night
    crates(12)
    bodyOf(1).playerCtl!.cash = 77
    await run(1)
    const paper = host.onPaper()!
    const kept = JSON.stringify(serializeWorld(paper.world))
    await vi.advanceTimersByTimeAsync(0)
    crew.splice(0)
    const world = deserializeWorld(JSON.parse(kept))
    expect(JSON.stringify(serializeWorld(world))).toBe(kept)
    const [bramsPlace, cleosPlace] = [tickets.get('Bram'), tickets.get('Cleo')]
    for (const end of open.splice(0)) end()
    night.host = night.makeHost()
    night.host.takeUp({ ...paper, world })
    void night.host.start()
    await run(1)
    const bram = await board('Bram', bramsPlace)
    await board('Cleo', cleosPlace)
    await run(1)
    expect(bram.renderView().self?.playerCtl).toMatchObject({ playerId: 1, cash: 77 })
    expectAlike(night, bram)
  })
})
