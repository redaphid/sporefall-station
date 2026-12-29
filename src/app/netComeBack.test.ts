import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Entity } from '../game/entity'
import { applyDamage } from '../game/systems/combat'
import { emptyInput } from '../game/types'
import { decodeJson, encodeJson } from '../net/framing/codec'
import type { HelloMsg } from '../net/protocol/messages'
import { MAX_PLAYERS, MsgType, type Transport, type TransportEvent } from '../net/types'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import type { KeptPlace, Ticket } from './keptPlace'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import { whyOver } from './whyOver'

// Odile hosts. Bram keeps getting off the bus and back on.
//
// Real sessions and the relay's own planner, so a closed page is a closed
// socket and a refusal hangs up as it does online.

let clock = 0
const still = { sample: () => emptyInput() }
const open: (() => void)[] = []

type Role = Transport['role']

/** Bluetooth, as far as a refusal goes: one phone, one link, and a host that cannot hang up on it. */
const radio = () => {
  const ends: Partial<Record<Role, (e: TransportEvent) => void>> = {}
  const later = (to: Role, e: TransportEvent) => Promise.resolve().then(() => ends[to]?.(e))
  const end = (role: Role): Transport => {
    const [far, me] = role === 'host' ? (['client', 'host'] as const) : (['host', 'bram'] as const)
    return {
      role,
      medium: 'bluetooth',
      maxPacket: 180,
      start: async () => {},
      stop: async () => {},
      sendPacket: (_, bytes) => later(far, { type: 'data', peer: me, bytes }),
      on: (h) => {
        ends[role] = h
        return () => {}
      },
      peers: () => [role === 'host' ? 'bram' : 'host'],
    }
  }
  return {
    end,
    link: async (type: 'peerConnected' | 'peerDisconnected') => {
      const news = (peer: string) => (type === 'peerConnected' ? { type, peer } : { type, peer, reason: 'remote' as const })
      await Promise.all([later('host', news('bram')), later('client', news('host'))])
    },
  }
}

/** What outlives a closed page: the ticket in the phone's storage. */
interface Phone {
  ticket?: Ticket
}
const placeOf = (phone: Phone): KeptPlace => {
  let ticket = phone.ticket
  return {
    get ticket() {
      return ticket
    },
    keep: (t) => void (phone.ticket = { slot: t.slot, token: t.token }),
    forget: () => {
      ticket = undefined
      phone.ticket = undefined
    },
  }
}

const run = async (ms: number, ...sessions: { tick: () => void }[]): Promise<void> => {
  for (let t = 0; t < ms; t += 100) {
    clock += 100
    for (const s of sessions) for (let i = 0; i < 3; i++) s.tick()
    await vi.advanceTimersByTimeAsync(100)
  }
}

const hosting = async (hub: Hub, seed = 3, started = true) => {
  const line = new WsTransport('host', 'AF98', 'ws://relay/ws', hub.connect)
  const host = new NetHostSession(seed, 'Odile', still, line, 'normal', () => clock)
  await host.start()
  if (started) host.beginGame()
  open.push(() => void line.stop())
  return Object.assign(host, {
    line,
    crew: () => host.world.entities.filter((e) => e.playerCtl && !e.dead),
    /** Nobody aboard but the players. */
    hush: () => {
      for (const e of host.world.entities) if (e.ai) e.dead = true
    },
  })
}

/** Open the game on `phone` and join. A page that is left hangs up for good; one nobody ticks is asleep, its socket open. */
const visit = async (hub: Hub, phone: Phone, name = 'Bram') => {
  const line = new WsTransport('client', 'AF98', 'ws://relay/ws', hub.connect)
  const me = new NetClientSession(name, still, line, () => clock, placeOf(phone))
  await me.start()
  open.push(() => void line.stop())
  await vi.advanceTimersByTimeAsync(50)
  return Object.assign(me, { leave: () => me.close() })
}

type Host = Awaited<ReturnType<typeof hosting>>
const bodyOf = (host: Host, friend: NetClientSession) => host.world.byId.get(host.peersBySlot.get(friend.slot)!.entityId!)!
const fillPockets = (host: Host, friend: NetClientSession) => {
  const body = bodyOf(host, friend)
  body.playerCtl!.cash = 101
  body.loadout!.inventory.push({ itemId: 'keycard', qty: 1 })
  return body
}

beforeEach(() => {
  clock = 0
  vi.useFakeTimers()
})
afterEach(() => {
  for (const close of open.splice(0)) close()
  vi.useRealTimers()
})

describe('a friend who closed the game and joins again', () => {
  it('gets their own body back, with everything on it', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    host.hush()
    const phone: Phone = {}
    const bram = await visit(hub, phone)
    const body = fillPockets(host, bram)
    await bram.leave()
    await run(60_000, host)
    expect(body.status!.stun).toBeGreaterThan(0)

    const again = await visit(hub, phone)
    await run(300, host, again)
    expect(again.phase).toBe('playing')
    expect(bodyOf(host, again)).toBe(body)
    expect(again.peekView().self?.id).toBe(body.id)
    expect(body.playerCtl!.cash).toBe(101)
    expect(body.loadout!.inventory.map((s) => s.itemId)).toContain('keycard')
    expect(body.status!.stun).toBe(0)
    expect(host.crew()).toHaveLength(2)
  })

  it('as many times as they like', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    host.hush()
    const phone: Phone = {}
    let bram = await visit(hub, phone)
    const body = fillPockets(host, bram)
    for (let stop = 0; stop < 5; stop++) {
      await bram.leave()
      await run(80_000, host)
      expect(host.peersBySlot.size).toBe(0)
      bram = await visit(hub, phone)
      expect(bodyOf(host, bram)).toBe(body)
    }
    expect(host.crew()).toHaveLength(2)
  })

  it('has a way in to a full room, where a stranger has none', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    host.hush()
    const phone: Phone = {}
    const bram = await visit(hub, phone)
    const body = bodyOf(host, bram)
    for (let i = 2; i < MAX_PLAYERS; i++) await visit(hub, {}, `Friend ${i}`)
    expect(host.crew()).toHaveLength(MAX_PLAYERS)
    await bram.leave()
    const stranger = await visit(hub, {}, 'Stranger')
    expect(stranger.phase).toBe('rejected')
    const again = await visit(hub, phone)
    expect(bodyOf(host, again)).toBe(body)
    expect(host.crew()).toHaveLength(MAX_PLAYERS)
  })

  it.each([
    ['their place ran out', async (host: Host) => run(301_000, host)],
    ['their body was killed for good', async (host: Host) => void (host.crew()[1].dead = true)],
    ['the crew started over', async (host: Host) => host.restart()],
    ['the crew started over on another station', async (host: Host) => host.restart(44)],
  ])('is let in as new when %s, and their phone keeps the new place', async (_, meanwhile) => {
    const hub = new Hub()
    const host = await hosting(hub)
    host.hush()
    const phone: Phone = {}
    const bram = await visit(hub, phone)
    const old = fillPockets(host, bram)
    const { token } = phone.ticket!
    await bram.leave()
    await meanwhile(host)
    host.hush()

    const hangUp = vi.spyOn(host.line, 'drop')
    const again = await visit(hub, phone)
    await run(300, host, again)
    expect(again.phase).toBe('playing')
    expect(hangUp).not.toHaveBeenCalled() // in on the first asking
    expect(bodyOf(host, again)).not.toBe(old)
    expect(bodyOf(host, again).playerCtl!.cash).toBe(0)
    expect(host.crew()).toHaveLength(2)
    expect(phone.ticket!.token).not.toBe(token)
    await again.leave()
    expect(bodyOf(host, await visit(hub, phone))).toBe(host.crew()[1])
  })
})

describe('nobody takes a body that is not theirs', () => {
  it('a name, a code and a good guess at the seat are no secret', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    host.hush()
    const phone: Phone = {}
    const bram = await visit(hub, phone)
    const body = fillPockets(host, bram)
    await bram.leave()
    const { slot, token } = phone.ticket!
    for (const ticket of [undefined, { slot, token: 'guess' }, { slot, token: '' }, { slot: slot + 1, token }, { slot: 0, token }, { slot, token: token.slice(1) }]) {
      const scrounger = await visit(hub, { ticket }, 'Bram')
      expect(scrounger.phase).toBe('playing')
      expect(bodyOf(host, scrounger)).not.toBe(body)
      expect(bodyOf(host, scrounger).playerCtl!.cash).toBe(0)
    }
    expect(bodyOf(host, await visit(hub, phone))).toBe(body)
  })

  it('nor does a guess put out a player whose phone is only quiet', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    host.hush()
    const phone: Phone = {}
    const bram = await visit(hub, phone)
    const { peer } = host.peersBySlot.get(bram.slot)!
    await run(3_000, host)
    await visit(hub, { ticket: { slot: bram.slot, token: 'guess' } }, 'Bram')
    expect(host.peersBySlot.get(bram.slot)!.peer).toBe(peer)
    await run(1_000, host, bram)
    expect(bram.phase).toBe('playing')
  })

  it('another room that got the same code gives a new body, and leaves its own crew alone', async () => {
    const hub = new Hub()
    const first = await hosting(hub)
    const phone: Phone = {}
    const bram = await visit(hub, phone)
    await bram.leave()
    await first.line.stop() // no Bye: the host's phone died
    const kept = { ...phone.ticket! }

    const second = await hosting(hub, 9)
    second.hush()
    const cleo = await visit(hub, {}, 'Cleo')
    expect(cleo.slot).toBe(kept.slot) // the seat Bram had in the other run
    const again = await visit(hub, { ticket: kept })
    await run(3_000, second, cleo, again)
    expect(again.phase).toBe('playing')
    expect(cleo.phase).toBe('playing')
    expect(again.slot).not.toBe(cleo.slot)
    expect(bodyOf(second, again)).not.toBe(bodyOf(second, cleo))
  })

  it('a screen still playing keeps its place from a copy of its own ticket', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    host.hush()
    const phone: Phone = {}
    const bram = await visit(hub, phone)
    const body = fillPockets(host, bram)
    await run(2_000, host, bram)
    const copy = await visit(hub, { ticket: { ...phone.ticket! } })
    await run(2_000, host, bram, copy)
    expect(bram.phase).toBe('playing')
    expect(bodyOf(host, bram)).toBe(body)
    expect(copy.phase).toBe('playing')
    expect(bodyOf(host, copy)).not.toBe(body)
  })
})

describe('the old line still looks open', () => {
  it('a phone that has said nothing for a while hands its place to the screen that asks', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    host.hush()
    const phone: Phone = {}
    const asleep = await visit(hub, phone)
    const body = fillPockets(host, asleep)
    await run(2_000, host) // Bram's old tab is behind the new one, its socket open

    const awake = await visit(hub, { ticket: { ...phone.ticket! } })
    expect(bodyOf(host, awake)).toBe(body)
    expect(host.peersBySlot.size).toBe(1)
    await run(2_000, host, awake)
    expect(awake.phase).toBe('playing')
    expect(body.playerCtl!.cash).toBe(101)
    expect(host.crew()).toHaveLength(2)

    // The old screen says so as soon as it is looked at, and does not fight for the seat.
    await run(300, host, awake, asleep)
    expect(asleep.phase).toBe('rejected')
    await run(15_000, host, awake, asleep)
    expect(asleep.phase).toBe('rejected')
    expect(asleep.over).toBe(true)
    expect(asleep.menuTitle()).toBe('DISCONNECTED')
    expect(asleep.peekView().missionText).toBe("You're playing on another screen")
    expect(awake.phase).toBe('playing')
    expect(bodyOf(host, awake)).toBe(body)
  })
})

describe('three screens, one Bram', () => {
  /** Every Hello this screen puts on the line from now on. */
  const hellos = (screen: NetClientSession) => vi.spyOn(screen as unknown as { sendHello: () => void }, 'sendHello')

  it('a screen that got in by a claim gives way for good to the next one', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    host.hush()
    const phone: Phone = {}
    const first = await visit(hub, phone)
    const body = fillPockets(host, first)
    await first.leave()

    const second = await visit(hub, phone)
    expect(bodyOf(host, second)).toBe(body)
    await run(1_000, host, second)
    await run(3_000, host) // in a pocket

    const said = hellos(second)
    const third = await visit(hub, { ticket: { ...phone.ticket! } })
    expect(bodyOf(host, third)).toBe(body)
    expect(second.phase).toBe('rejected')
    expect(second.peekView().missionText).toBe("You're playing on another screen")

    // The third is slow to load, and says nothing for longer than a claim waits.
    await run(3_000, host, second)
    expect(said).not.toHaveBeenCalled()
    expect(second.phase).toBe('rejected')
    await run(3_000, host, second, third)
    expect(bodyOf(host, third)).toBe(body)
    expect(third.phase).toBe('playing')
    expect(host.crew()).toHaveLength(2)
  })

  it('and any no after a Welcome ends the visit, on a line that stays open too', async () => {
    const air = radio()
    const host = new NetHostSession(3, 'Odile', still, air.end('host'), 'normal', () => clock)
    await host.start()
    host.beginGame()
    const bram = new NetClientSession('Bram', still, air.end('client'), () => clock, placeOf({ ticket: { slot: 1, token: 'from last week' } }))
    await bram.start()
    await air.link('peerConnected')
    await run(500, host, bram)
    expect(bram.phase).toBe('playing')

    const said = hellos(bram)
    const [seat] = host.peersBySlot.values()
    seat.queue.queueReliable(encodeJson(MsgType.Reject, { reason: 'Odile has had enough' }))
    await run(3_000, host, bram)
    expect(bram.phase).toBe('rejected')
    expect(bram.peekView().missionText).toBe('Odile has had enough')
    expect(whyOver(bram.rejectReason)).toEqual({ who: [], text: 'Odile has had enough', hint: '' })
    expect(said).not.toHaveBeenCalled()
    expect((host as Host).world.entities.filter((e) => e.playerCtl && !e.dead)).toHaveLength(2)
  })
})

describe('a no without a reason worth the name', () => {
  it.each([[null], [[]], [{}], [{ reason: 7 }], [{ reason: { toString: 'no' } }], [{ reason: 'no '.repeat(500) }]])('%#: still ends the visit, and can still be read', async (no) => {
    const air = radio()
    const host = new NetHostSession(3, 'Odile', still, air.end('host'), 'normal', () => clock)
    await host.start()
    host.beginGame()
    const bram = new NetClientSession('Bram', still, air.end('client'), () => clock)
    await bram.start()
    await air.link('peerConnected')
    await run(500, host, bram)
    const [seat] = host.peersBySlot.values()
    seat.queue.queueReliable(encodeJson(MsgType.Reject, no as object))
    await run(3_000, host, bram)
    expect([bram.phase, bram.over, bram.menuTitle()]).toEqual(['rejected', true, 'DISCONNECTED'])
    expect(typeof bram.rejectReason).toBe('string')
    expect(bram.rejectReason.length).toBeLessThanOrEqual(160)
    expect(() => bram.peekView()).not.toThrow()
  })
})

describe('the five minutes', () => {
  const setOut = async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    host.hush()
    const phone: Phone = {}
    const bram = await visit(hub, phone)
    const body = fillPockets(host, bram)
    const lying = () => host.world.entities.filter((e) => e.pickup?.itemId === 'keycard')
    const before = lying().length
    return { hub, host, phone, bram, body, dropped: () => lying().slice(before) }
  }

  it('a body left behind is safe from everything, and after they are back until they press something', async () => {
    const { hub, host, phone, bram, body } = await setOut()
    await bram.leave()
    await run(1_000, host)
    for (let i = 0; i < 5; i++) {
      expect(applyDamage(host.world, body, 500, 0, 0, 5, 0)).toBeNull()
      await run(55_000, host)
    }
    const again = await visit(hub, phone)
    await run(3_000, host, again)
    expect(bodyOf(host, again)).toBe(body)
    expect(body.status!.stun).toBe(0)
    expect(applyDamage(host.world, body, 500, 0, 0, 5, 0)).toBeNull()
    vi.spyOn(still, 'sample').mockReturnValue({ ...emptyInput(), moveX: 1 })
    await run(500, host, again)
    vi.restoreAllMocks()
    expect(applyDamage(host.world, body, 5, 0, 0, 0, 0)).toBe(5)
  })

  it('at 4:55 the place is there, and the card is still on them', async () => {
    const { hub, host, phone, bram, body, dropped } = await setOut()
    await bram.leave()
    await run(295_000, host)
    expect(dropped()).toEqual([])
    const again = await visit(hub, phone)
    await run(300, host, again)
    expect(bodyOf(host, again)).toBe(body)
    expect(body.loadout!.inventory.map((s) => s.itemId)).toContain('keycard')
  })

  it('at 5:01 it is given up: the card lies where they stood, once, and whoever steps on it has it', async () => {
    const { hub, host, phone, bram, body, dropped } = await setOut()
    body.pos.x -= 3 // or the next one to come aboard lands on it
    const at = { ...body.pos }
    await bram.leave()
    await run(301_000, host)
    expect(host.crew()).toEqual([host.self])
    expect(dropped().map((e) => [e.pos, e.pickup!.qty])).toEqual([[at, 1]])
    const again = await visit(hub, phone)
    await run(300, host, again)
    expect(bodyOf(host, again)).not.toBe(body)
    expect(bodyOf(host, again).loadout!.inventory.map((s) => s.itemId)).not.toContain('keycard')
    host.self.pos = { ...at }
    await run(1_000, host, again)
    expect(host.self.loadout!.inventory.filter((s) => s.itemId === 'keycard')).toHaveLength(1)
    expect(dropped()).toEqual([])
  })

  it('the captain dies meanwhile: the run waits half a minute for them, and then it is over', async () => {
    const { host, bram } = await setOut()
    await bram.leave()
    host.world.revivesLeft = 0
    host.self.dead = true
    await run(25_000, host)
    expect(host.world.gameOver).toBe(false)
    await run(10_000, host)
    expect(host.world.gameOver).toBe(true)
  })
})

describe('a friend who is dead for good', () => {
  const buried = async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    host.hush()
    const bram = await visit(hub, {})
    await run(1_000, host, bram)
    const body = bodyOf(host, bram)
    host.world.revivesLeft = 0
    body.dead = true
    await run(1_000, host, bram)
    expect(bram.renderView().self!.dead).toBe(true)
    return { host, bram, body }
  }

  const lift = async (host: Host): Promise<void> => {
    const { exit } = host.world.level
    host.world.mission.exitUnlocked = true
    host.self.pos = { x: exit.x + 0.5, y: exit.y + 0.5 }
    await run(100, host)
    host.hush()
  }

  it('nods off, and the others go down: the body that waits for them there is theirs, and has nothing on it', async () => {
    const { host, bram, body } = await buried()
    await run(20_000, host)
    await lift(host)
    expect(host.crew()).toHaveLength(2)
    await run(20_000, host)
    await run(8_000, host, bram)
    expect(bram.phase).toBe('playing')
    expect(bram.renderView().self).toMatchObject({ id: body.id })
    expect(bram.renderView().self!.dead).toBeFalsy()
    expect(bodyOf(host, bram).loadout!.inventory.filter((s) => s.itemId !== 'rivetDriver')).toEqual([])
    expect(host.crew()).toHaveLength(2)
  })

  it.each([
    ['said goodbye', async (bram: NetClientSession) => bram.close()],
    ['lost the page', async (_: NetClientSession, host: Host) => host.line.drop(host.peersBySlot.get(1)!.peer)],
  ])('%s, and joins again: one new body, and still one after the lift', async (_, goes) => {
    const hub = new Hub()
    const host = await hosting(hub)
    host.hush()
    const phone: Phone = {}
    const bram = await visit(hub, phone)
    await run(1_000, host, bram)
    host.world.revivesLeft = 0
    bodyOf(host, bram).dead = true
    await run(1_000, host, bram)
    await goes(bram, host)
    await run(1_000, host)
    const again = await visit(hub, phone)
    await run(500, host, again)
    expect(again.phase).toBe('playing')
    expect(host.crew()).toHaveLength(2)
    await lift(host)
    await run(500, host, again)
    expect(host.crew()).toHaveLength(2)
    expect(host.crew()).toContain(bodyOf(host, again))
  })

  it('joins again as new and gets another chair: nobody steps out of the lift for the old one', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    host.hush()
    const ann = await visit(hub, {}, 'Ann')
    const phone: Phone = {}
    const bram = await visit(hub, phone)
    expect([ann.slot, bram.slot]).toEqual([1, 2])
    await ann.leave()
    await run(301_000, host, bram)
    bodyOf(host, bram).dead = true
    await run(1_000, host, bram)
    host.line.drop(host.peersBySlot.get(2)!.peer)
    await run(1_000, host)
    const again = await visit(hub, phone)
    await run(500, host, again)
    expect(again.slot).toBe(1)
    await lift(host)
    await run(500, host, again)
    expect(host.crew().map((e) => e.playerCtl!.playerId)).toEqual([0, 1])
  })

  it('whose phone nodded off has the same seat when it wakes, and watches the same friend', async () => {
    const { host, bram, body } = await buried()
    const { slot } = bram
    await run(60_000, host)
    await run(8_000, host, bram)
    expect([bram.phase, bram.slot]).toEqual(['playing', slot])
    expect(bram.renderView().self).toMatchObject({ id: body.id, dead: true })
    expect(host.crew()).toHaveLength(1)
    // The room where they fell is still in their book. Odile has long gone on to another.
    const odile = host.world.entities.find((e) => e.playerCtl?.playerId === 0)!
    const off = (e: Entity, from: Entity) => Math.max(Math.abs(e.pos.x - from.pos.x), Math.abs(e.pos.y - from.pos.y))
    const [{ pos }] = host.world.entities.filter((e) => e.kind === 'interactable').sort((a, b) => off(b, body) - off(a, body))
    odile.pos = { ...pos }
    const scenery = () => bram.renderView().entities.filter((e) => !e.playerCtl && off(e, odile) < 9 && off(e, body) > 24)
    expect(scenery().length).toBeLessThan(2) // what they are all here for, and no more
    for (let i = 0; i < 10; i++) {
      bram.watch(0)
      await run(100, host, bram)
    }
    expect(scenery().length).toBeGreaterThan(5)
  })
})

describe('an old build and a new one', () => {
  /** A host from before `orNew`: the word is not there to be read. */
  const older = (host: Host): Host => {
    const h = host as unknown as { handleMessage: (p: unknown, msg: Uint8Array) => void }
    const listen = h.handleMessage.bind(host)
    h.handleMessage = (p, msg) => {
      if (msg[0] !== MsgType.Hello) return listen(p, msg)
      const hello = decodeJson<HelloMsg>(msg)
      if (hello.rejoin) delete hello.rejoin.orNew
      listen(p, encodeJson(MsgType.Hello, hello))
    }
    return host
  }

  it('an older host gives the body back too', async () => {
    const hub = new Hub()
    const host = older(await hosting(hub))
    host.hush()
    const phone: Phone = {}
    const bram = await visit(hub, phone)
    const body = fillPockets(host, bram)
    await bram.leave()
    expect(bodyOf(host, await visit(hub, phone))).toBe(body)
  })

  it('over Bluetooth, where nobody hangs up, it asks again on the same line', async () => {
    const air = radio()
    const host = new NetHostSession(3, 'Odile', still, air.end('host'), 'normal', () => clock)
    await host.start()
    host.beginGame()
    older(host as Host)
    const phone: Phone = { ticket: { slot: 1, token: 'from last week' } }
    const bram = new NetClientSession('Bram', still, air.end('client'), () => clock, placeOf(phone))
    await bram.start()
    await air.link('peerConnected')
    await run(1_000, host, bram)
    expect(bram.phase).toBe('playing')
    expect(phone.ticket!.token).toBe(host.peersBySlot.get(bram.slot)!.token)
    expect(host.peersBySlot.size).toBe(1)
  })

  it('turned away by an older host, the phone asks again as anyone would', async () => {
    const hub = new Hub()
    const host = older(await hosting(hub))
    host.hush()
    const phone: Phone = {}
    const bram = await visit(hub, phone)
    await bram.leave()
    await run(301_000, host)
    const seen: string[] = []
    const again = await visit(hub, phone)
    again.onPhaseChange = (p) => seen.push(p)
    await run(1_000, host, again)
    expect(again.phase).toBe('playing')
    expect(seen).not.toContain('ended')
    expect(seen).not.toContain('rejected')
    expect(host.crew()).toHaveLength(2)
    expect(host.peersBySlot.size).toBe(1)
    await run(5_000, host, again)
    expect(again.phase).toBe('playing')
  })
})

describe('nothing to come back to', () => {
  it('the host says goodbye, and the phone forgets', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const phone: Phone = {}
    const bram = await visit(hub, phone)
    expect(phone.ticket).toBeDefined()
    await host.close()
    await run(500, bram)
    expect(bram.phase).toBe('ended')
    expect(phone.ticket).toBeUndefined()
  })

  it('a friend who left the lobby comes back to the lobby', async () => {
    const hub = new Hub()
    const host = await hosting(hub, 3, false)
    const phone: Phone = {}
    await (await visit(hub, phone)).leave()
    await run(300, { tick: () => {} })
    const again = await visit(hub, phone)
    expect(again.phase).toBe('lobby')
    expect(host.lobbyPlayers().map((p) => p.name)).toEqual(['Odile', 'Bram'])
    host.beginGame()
    await run(300, host, again)
    expect(again.phase).toBe('playing')
    expect(host.crew()).toHaveLength(2)
  })
})
