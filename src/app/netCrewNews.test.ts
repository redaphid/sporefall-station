import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { emptyInput } from '../game/types'
import { encodeJson } from '../net/framing/codec'
import type { StateMsg } from '../net/protocol/messages'
import { MAX_PLAYERS, MsgType } from '../net/types'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import type { Ticket } from './keptPlace'
import { linkChip } from './linkHealth'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import type { Session } from './session'

// Cleo hosts, P1 to the station. Bram (P2) has the bad phone, Odile (P3) stands next
// to where he was. What each of them reads, over the relay's own planner.

let clock = 0
const still = { sample: () => emptyInput() }
const open: (() => void)[] = []

const boarding = async (friends: string[], start = (host: NetHostSession): void => host.beginGame()) => {
  const hub = new Hub()
  const line = new WsTransport('host', 'AF98', 'ws://relay/ws', hub.connect)
  const host = new NetHostSession(3, 'Cleo', still, line, 'normal', () => clock)
  await host.start()
  open.push(() => void line.stop())
  const join = async (name: string, ticket?: Ticket) => {
    const wire = new WsTransport('client', 'AF98', 'ws://relay/ws', hub.connect)
    const me = new NetClientSession(name, still, wire, () => clock, ticket && { ticket, keep: () => {}, forget: () => {} })
    await me.start()
    open.push(() => void wire.stop())
    await vi.advanceTimersByTimeAsync(50)
    /** The phone is switched off: no goodbye. */
    const die = (): Promise<void> => {
      me.sayBye = () => {}
      return me.close()
    }
    return Object.assign(me, { die })
  }
  const crew: Awaited<ReturnType<typeof join>>[] = []
  for (const name of friends) crew.push(await join(name))
  start(host)
  for (const e of host.world.entities) if (e.ai) e.dead = true
  /** Every line each screen was given to read, in order. */
  const read = new Map<Session, string[]>()
  const heard = new Map<Session, number>()
  const run = async (seconds: number, ...awake: Session[]): Promise<void> => {
    for (let t = 0; t < seconds * 10; t++) {
      clock += 100
      for (const s of awake) {
        for (let i = 0; i < 3; i++) s.tick()
        const line = s.renderView().crewNews
        if (!line || line.n === heard.get(s)) continue
        heard.set(s, line.n)
        read.set(s, [...(read.get(s) ?? []), line.text])
      }
      await vi.advanceTimersByTimeAsync(100)
    }
  }
  return { host, crew, run, join, reads: (s: Session) => read.get(s) ?? [], chip: () => linkChip(host.linkStatus()).text }
}

beforeEach(() => {
  clock = 0
  vi.useFakeTimers()
})
afterEach(() => {
  for (const close of open.splice(0)) close()
  vi.useRealTimers()
})

describe('what the crew hears about a phone', () => {
  it('nothing, while everyone plays', async () => {
    const { host, crew, run, reads } = await boarding(['Bram', 'Odile'])
    await run(120, host, ...crew)
    for (const s of [host, ...crew]) expect(reads(s)).toEqual([])
  })

  it('a phone in a pocket: the host and the other friend read of it, and that it is back; its owner reads nothing', async () => {
    const { host, crew, run, reads } = await boarding(['Bram', 'Odile'])
    const [bram, odile] = crew
    await run(2, host, bram, odile)
    await run(20, host, odile)
    expect(reads(host)).toEqual(["P2's phone went quiet"])
    expect(reads(odile)).toEqual(["P2's phone went quiet"])
    await run(20, host, bram, odile)
    expect(reads(host)).toEqual(["P2's phone went quiet", 'P2 is back'])
    expect(reads(odile)).toEqual(["P2's phone went quiet", 'P2 is back'])
    expect(reads(bram)).toEqual([])
  })

  it('Main menu: left, not quiet, and said once', async () => {
    const { host, crew, run, reads } = await boarding(['Bram', 'Odile'])
    const [bram, odile] = crew
    await run(2, host, bram, odile)
    await bram.close()
    await run(3, host, odile)
    expect(reads(odile)).toEqual([])
    await run(150, host, odile)
    expect(reads(odile)).toEqual(['P2 left the run'])
    expect(reads(host)).toEqual(reads(odile))
  })

  it('a goodbye does not cost the place, and the return is told', async () => {
    const { host, crew, run, join, reads } = await boarding(['Bram', 'Odile'])
    const [bram, odile] = crew
    await run(2, host, bram, odile)
    const body = host.peersBySlot.get(1)!.entityId
    const token = host.peersBySlot.get(1)!.token
    await bram.close()
    await run(30, host, odile)
    const again = await join('Bram', { slot: 1, token })
    await run(5, host, odile, again)
    expect(host.peersBySlot.get(1)!.entityId).toBe(body)
    expect(reads(odile)).toEqual(['P2 left the run', 'P2 is back'])
  })

  it('a goodbye from someone who was never let in changes nothing', async () => {
    const { host, crew, run, reads } = await boarding(['Bram'])
    const door = host as unknown as { onPeerConnected(peer: string): void; onData(peer: string, bytes: Uint8Array, datagram: boolean): void }
    door.onPeerConnected('a hand on the airlock')
    door.onData('a hand on the airlock', encodeJson(MsgType.Bye, {}), true)
    await run(30, host, ...crew)
    expect(reads(host)).toEqual([])
  })

  it('a phone switched off: quiet, and gone when its place is', async () => {
    const { host, crew, run, reads } = await boarding(['Bram', 'Odile'])
    const [bram, odile] = crew
    await run(2, host, bram, odile)
    await bram.die()
    await run(290, host, odile)
    expect(reads(odile)).toEqual(["P2's phone went quiet"])
    await run(20, host, odile)
    expect(reads(odile)).toEqual(["P2's phone went quiet", 'P2 left the run'])
    expect(reads(host)).toEqual(reads(odile))
    await run(120, host, odile)
    expect(reads(host)).toHaveLength(2)
  })

  it('asleep first, the line lost after: one silence, told once', async () => {
    const { host, crew, run, reads } = await boarding(['Bram', 'Odile'])
    const [bram, odile] = crew
    await run(2, host, bram, odile)
    await run(3, host, odile)
    await bram.die()
    await run(2, host, odile)
    expect(reads(host)).toEqual(["P2's phone went quiet"])
    await run(60, host, odile)
    expect(reads(host)).toHaveLength(1)
  })

  it('the news is gone from the wire when it is old, and a run without news sends no word of it', async () => {
    const { host, crew, run } = await boarding(['Bram', 'Odile'])
    const state = (): StateMsg => (host as unknown as { stateMsg(): StateMsg }).stateMsg()
    await run(2, host, ...crew)
    expect('crew' in state()).toBe(false)
    await run(5, host, crew[1])
    expect(state().crew).toMatchObject({ word: 'quiet', who: [1] })
    await run(6, host, crew[1])
    expect('crew' in state()).toBe(false)
  })

  it('run it back with one of them away: the new run says so afresh, and nobody "left"', async () => {
    const { host, crew, run, reads } = await boarding(['Bram', 'Odile'])
    const [bram, odile] = crew
    await run(2, host, bram, odile)
    await run(10, host, odile)
    host.restart()
    await run(10, host, odile)
    await run(10, host, bram, odile)
    expect(reads(odile)).toEqual(["P2's phone went quiet", "P2's phone went quiet", 'P2 is back'])
  })

  it('a friend who comes when the others are some floors down: all read of it but them', async () => {
    const { host, crew, run, join, reads } = await boarding(['Bram'])
    const [bram] = crew
    await run(2, host, bram)
    const odile = await join('Odile') // still on the first floor
    await run(8, host, bram, odile)
    for (const s of [host, bram, odile]) expect(reads(s)).toEqual([])
    const { world } = host
    Object.assign(world.mission, { complete: true, exitUnlocked: true, lockdownTick: -1e6 })
    for (const e of world.entities) if (e.playerCtl) for (const q of [e.pos, e.prevPos]) Object.assign(q, { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 })
    await run(3, host, bram, odile)
    expect(world.floor).toBe(2)
    for (const s of [host, bram, odile]) expect(reads(s), 'nobody is new for having taken the stairs').toEqual([])
    const ilse = await join('Ilse')
    await run(20, host, bram, odile, ilse)
    for (const s of [host, bram, odile]) expect(reads(s)).toEqual(['P4 joined the run'])
    expect(reads(ilse)).toEqual([])
    const again = host.peersBySlot.get(3)!.token
    await ilse.close()
    await run(30, host, bram, odile)
    const back = await join('Ilse', { slot: 3, token: again })
    await run(8, host, bram, odile, back)
    for (const s of [host, bram, odile]) expect(reads(s)).toEqual(['P4 joined the run', 'P4 left the run', 'P4 is back'])
    expect(reads(back)).toEqual([])
  })

  // The host's page is loaded again on the third floor. The watch is a new one, the run is
  // not, and Bram and Odile have been in it all evening.
  it.each([['at once', 0], ['a second later', 1], ['a minute later', 60]])('a run picked up again, and the old friends are back %s: old friends', async (_, wait) => {
    const { host, crew, run } = await boarding(['Bram', 'Odile'])
    await run(2, host, ...crew)
    const tickets = [1, 2].map((slot) => ({ slot, token: host.peersBySlot.get(slot)!.token }))
    const { world, ...paper } = host.onPaper()!
    const kept = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(world))))
    kept.floor = 3
    for (const close of open.splice(0)) close()

    const night = await boarding([], (again) => again.takeUp({ ...paper, world: kept }))
    await night.run(wait, night.host)
    const [bram, odile] = [await night.join('Bram', tickets[0]), await night.join('Odile', tickets[1])]
    await night.run(20, night.host, bram, odile)
    expect(night.host.world.entities.filter((e) => e.playerCtl && !e.dead)).toHaveLength(3)
    const all = [night.host, bram, odile]
    for (const s of all) expect(night.reads(s).join()).not.toContain('joined')
    expect(night.reads(night.host)).toEqual(wait < 4 ? [] : ['P2 and P3 went quiet', 'P2 and P3 are back'])

    const cleo = await night.join('Cleo')
    await night.run(8, ...all, cleo)
    for (const s of all) expect(night.reads(s).at(-1), 'and she is new').toBe('P4 joined the run')
    expect(night.reads(cleo)).toEqual([])
  })

  it('a friend who has yet to give a name is nobody to miss', async () => {
    const { host, crew, run, reads } = await boarding(['Bram'])
    ;(host as unknown as { onPeerConnected(peer: string): void }).onPeerConnected('a hand on the airlock')
    await run(60, host, ...crew)
    expect(reads(host)).toEqual([])
  })
})

describe('who is gone, for whoever counts heads', () => {
  const state = (host: NetHostSession): StateMsg => (host as unknown as { stateMsg(): StateMsg }).stateMsg()

  it('a goodbye: on every phone from the moment it is news, until the place is given up', async () => {
    const { host, crew, run } = await boarding(['Bram', 'Odile'])
    const [bram, odile] = crew
    await run(2, host, bram, odile)
    for (const s of [host, ...crew]) expect(s.renderView().gone).toBeUndefined()
    expect('gone' in state(host)).toBe(false)
    await bram.close()
    await run(3, host, odile)
    expect(host.renderView().gone, 'a page loaded again says goodbye too').toBeUndefined()
    await run(3, host, odile)
    for (const s of [host, odile]) expect(s.renderView().gone).toEqual([1])
    await run(310, host, odile)
    for (const s of [host, odile]) expect(s.renderView().gone).toBeUndefined()
    expect(host.world.entities.some((e) => e.playerCtl?.playerId === 1 && !e.dead)).toBe(false)
  })

  it('back in their old body: not gone', async () => {
    const { host, crew, run, join } = await boarding(['Bram', 'Odile'])
    const [bram, odile] = crew
    await run(2, host, bram, odile)
    const { token } = host.peersBySlot.get(1)!
    await bram.close()
    await run(30, host, odile)
    expect(odile.renderView().gone).toEqual([1])
    const again = await join('Bram', { slot: 1, token })
    await run(3, host, odile, again)
    for (const s of [host, odile, again]) expect(s.renderView().gone).toBeUndefined()
  })

  it('a phone that only went quiet, or was switched off, still counts', async () => {
    const { host, crew, run } = await boarding(['Bram', 'Odile'])
    const [bram, odile] = crew
    await run(2, host, bram, odile)
    await run(20, host, odile)
    expect(host.renderView().gone).toBeUndefined()
    await bram.die()
    await run(20, host, odile)
    for (const s of [host, odile]) expect(s.renderView().gone).toBeUndefined()
  })

  it('both have gone: the host is alone with two coats', async () => {
    const { host, crew, run } = await boarding(['Bram', 'Odile'])
    await run(2, host, ...crew)
    await Promise.all(crew.map((c) => c.close()))
    await run(6, host)
    expect([...host.renderView().gone!].sort()).toEqual([1, 2])
  })
})

describe("the host's chip", () => {
  it('names the friend whose line it is, and never says the host is reconnecting', async () => {
    const { host, crew, run, chip } = await boarding(['Bram', 'Odile'])
    const [bram, odile] = crew
    await run(3, host, bram, odile)
    expect(chip()).toMatch(/ms$/)
    await run(3, host, bram)
    expect(chip()).toBe('P3: weak line')
    await run(4, host, bram)
    expect(chip()).toBe('P3 went quiet')
    await run(1, host, bram, odile)
    expect(chip()).toMatch(/ms$/)
  })

  it('two friends silent at once may be its own line: it names nobody', async () => {
    const { host, crew, run, chip } = await boarding(['Bram', 'Odile'])
    await run(3, host, ...crew)
    await run(8, host)
    expect(chip()).toBe('Weak connection')
  })

  it('a friend whose page is closed is off the chip at once', async () => {
    const { host, crew, run, chip } = await boarding(['Bram', 'Odile'])
    await run(3, host, ...crew)
    await crew[0].close()
    await run(20, host, crew[1])
    expect(chip()).toMatch(/ms$/)
  })
})

describe('the run is over, and somebody loads the page again', () => {
  // Their old body is dead, so they have nothing to come back to: they wait by the
  // airlock for "Run it back", with the host none the wiser that anything happened.
  const over = async (friends: string[]) => {
    const room = await boarding(friends)
    await room.run(2, room.host, ...room.crew)
    for (const e of room.host.world.entities) if (e.playerCtl) e.dead = true
    room.host.world.gameOver = true
    await room.run(1, room.host, ...room.crew)
    const seat = (slot: number): Ticket => ({ slot, token: room.host.peersBySlot.get(slot)!.token })
    return { ...room, seat }
  }

  it('nobody is told that they left, or went quiet, however long the others read', async () => {
    const { host, crew, run, join, reads, chip, seat } = await over(['Bram', 'Odile'])
    const [bram, odile] = crew
    const ticket = seat(1)
    await bram.close()
    await run(1, host, odile)
    const again = await join('Bram', ticket)
    expect(again.phase).toBe('lobby')
    await run(180, host, odile)
    expect(reads(host)).toEqual([])
    expect(reads(odile)).toEqual([])
    expect(chip()).not.toMatch(/quiet|weak/i)
    expect(host.renderView().gone).toBeUndefined()
  })

  it('and "Run it back" takes them, in the colour they had', async () => {
    const { host, crew, run, join, reads, seat } = await over(['Bram', 'Odile', 'Hanne'])
    const [bram, odile, hanne] = crew
    const ticket = seat(3)
    await bram.close()
    await run(100, host, odile, hanne) // nobody holds chair one any more
    expect(reads(host)).toEqual(['P2 left the run'])
    await hanne.close()
    const again = await join('Hanne', ticket)
    expect([again.phase, again.slot]).toEqual(['lobby', 3])
    host.restart()
    await run(20, host, odile, again)
    expect(again.phase).toBe('playing')
    expect(again.renderView().self?.playerCtl?.playerId).toBe(3)
    expect(reads(host)).toEqual(['P2 left the run'])
  })

  it('a line that dropped, told as quiet: told as back once they are at the airlock', async () => {
    const { host, crew, run, join, reads, seat } = await over(['Bram', 'Odile'])
    const [bram, odile] = crew
    const ticket = seat(1)
    await bram.die()
    await run(20, host, odile)
    expect(reads(host)).toEqual(["P2's phone went quiet"])
    await join('Bram', ticket)
    await run(20, host, odile)
    expect(reads(host)).toEqual(["P2's phone went quiet", 'P2 is back'])
  })

  it('they thought better of it and went home: now they have left', async () => {
    const { host, crew, run, join, reads, seat } = await over(['Bram', 'Odile'])
    const [bram, odile] = crew
    const ticket = seat(1)
    await bram.close()
    const again = await join('Bram', ticket)
    await run(10, host, odile)
    await again.close()
    await run(10, host, odile)
    expect(reads(host)).toEqual(['P2 left the run'])
  })

  it('a stranger who waits by the airlock was never in this run, and does not leave it either', async () => {
    const { host, crew, run, join, reads, chip } = await over(['Bram'])
    const cleo = await join('Odile')
    expect(cleo.phase).toBe('lobby')
    await run(60, host, ...crew)
    expect(chip()).not.toMatch(/quiet|weak/i)
    await cleo.close()
    await run(10, host, ...crew)
    expect(reads(host)).toEqual([])
  })

  it('the chair that is asked for is a wish: taken, or not a chair at all, they get the next free one', async () => {
    const { host, join, seat } = await over(['Bram'])
    expect(host.peersBySlot.get(1)!.name).toBe('Bram')
    for (const slot of [1, 0, -1, 1.5, 99, '2' as never, null as never]) {
      const guest = await join('Odile', { slot, token: 'whatever' })
      expect([slot, guest.phase, guest.slot]).toEqual([slot, 'lobby', 2])
      await guest.close()
      await vi.advanceTimersByTimeAsync(100)
    }
    expect(seat(1)).toBeDefined()
  })

  it('every chair taken: that is said, and nobody sits on the armrest', async () => {
    const { host, join } = await over(['Bram'])
    for (let i = 2; i < MAX_PLAYERS; i++) expect((await join(`Friend ${i}`)).slot).toBe(i)
    const late = await join('Odile')
    expect([late.phase, late.rejectReason]).toEqual(['rejected', 'lobby full'])
    expect(host.lobbyPlayers().map((p) => p.slot)).toEqual(Array.from({ length: MAX_PLAYERS }, (_, i) => i))
  })

  it("and the friends who are still in the run-over screen are watched as before", async () => {
    const { host, crew, run, reads, chip } = await over(['Bram', 'Odile'])
    await run(10, host, crew[1]!)
    expect(reads(host)).toEqual(["P2's phone went quiet"])
    expect(chip()).toBe('P2 went quiet')
  })
})
