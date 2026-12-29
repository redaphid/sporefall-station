import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { FakeRtcNet } from '../net/transport/fakeRtc'
import { RtcTransport } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { WsTransport, type WsLike } from '../net/transport/wsTransport'
import { MURMUR_BACK } from '../net/transport/wsWire'
import type { Transport } from '../net/types'
import type { KeptPlace, Ticket } from './keptPlace'
import { HOST_BUSY, HOST_OUT, LINK_COPY } from './linkHealth'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

// Bram stands at the hatch of a station that is open, and knocks. Twice tonight the
// knock went nowhere: once the wire it ran along was cut in that very second, and once
// the wire was gone before anybody had told Bram that there was somebody in there.

const still = { sample: () => emptyInput() }
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const hatch = async (place?: KeptPlace, relayMs = 20) => {
  const hub = new Hub(relayMs)
  const net = new FakeRtcNet()
  let asleep = false
  const unread: (() => void)[] = []
  /** Her phone may lie face down: what comes in is read when somebody picks it up. All but
   * the relay's murmur: a real phone murmurs nothing in its sleep, and this one's clock runs. */
  const herLine = (url: string): WsLike => {
    const socket = hub.connect(url)
    let read: WsLike['onmessage'] = null
    Object.defineProperty(socket, 'onmessage', {
      set: (to: WsLike['onmessage']) => void (read = to),
      get: () => (ev: { data: unknown }) => void (asleep && ev.data !== MURMUR_BACK ? unread.push(() => read?.(ev)) : read?.(ev)),
    })
    return socket
  }
  const dial = (role: 'host' | 'client') => new RtcTransport(new WsTransport(role, 'DAKY', 'ws://relay/ws', role === 'host' ? herLine : hub.connect), { makePeerConnection: net.makePeerConnection })
  const odile = dial('host')
  const host = new NetHostSession(3, 'Odile', still, odile, 'casual', undefined, (seed, mode) => worldFromRows(walledRoom(40, 12), { seed, mode, hostile: false }))
  await host.start()
  const line = dial('client')
  const bram = new NetClientSession('Bram', still, line, undefined, place)
  const read: string[] = []
  bram.onPhaseChange = (p) => read.push(p)
  /** Whose run has begun: the lobby page counts no ticks. */
  const begun = new Set<NetClientSession>()
  const sail = async (ms: number, him = bram) => {
    for (let t = 0; t < ms; t += 1000 / 30) {
      if (!asleep) host.tick()
      if (him.phase === 'playing') begun.add(him)
      if (begun.has(him)) him.tick()
      await vi.advanceTimersByTimeAsync(1000 / 30)
    }
  }
  return {
    hub,
    net,
    host,
    line,
    bram,
    read,
    sail,
    odile,
    asleep: (now: boolean) => {
      asleep = now
      if (!now) for (const letter of unread.splice(0)) letter()
    },
    /** The same phone, its page opened anew. */
    another: (his?: KeptPlace) => new NetClientSession('Bram', still, dial('client'), undefined, his),
    /** The next direct link opens, and carries nothing for as long as it lives. */
    stillborn: () => {
      const connect = net.connect.bind(net)
      net.connect = (a, b) => {
        net.connect = connect
        net.silent = true
        setTimeout(() => (net.silent = false), 2_500)
        connect(a, b)
      }
    },
    /** Bram walks from one wifi into the next. */
    newNetwork: () => {
      net.kill()
      hub.breakLines('client')
    },
    bodies: () => host.world.entities.filter((e) => e.playerCtl).length,
  }
}

describe('the direct link dies as it opens, with the knock on it', () => {
  it('for somebody who comes back to the run: they knock again by the relay, and are in', async () => {
    const f = await hatch()
    await f.bram.start()
    await f.sail(1_000)
    f.host.beginGame()
    await f.sail(6_000)
    const own = f.bram.renderView().self!.id
    f.stillborn()
    f.newNetwork()
    await f.sail(8_000)
    expect(f.read).toEqual(['lobby', 'starting', 'playing', 'reconnecting', 'playing'])
    expect([f.bram.renderView().self!.id, f.bodies(), f.host.peersBySlot.size]).toEqual([own, 2, 1])
    await f.sail(60_000)
    expect(f.host.world.tick - f.bram.renderView().snapshot!.tick).toBeLessThan(10)
    expect(f.line.pathOf('host')).toBe('p2p')
  })

  it('for somebody who comes back to the lobby', async () => {
    const f = await hatch()
    await f.bram.start()
    await f.sail(1_000)
    f.stillborn()
    f.newNetwork()
    await f.sail(8_000)
    expect([f.bram.phase, f.host.peersBySlot.size]).toEqual(['lobby', 1])
    f.host.beginGame()
    await f.sail(1_000)
    expect([f.bram.phase, f.bodies()]).toEqual(['playing', 2])
  })

  it.each([false, true])('for somebody new (the run going already: %s)', async (going) => {
    const f = await hatch()
    if (going) f.host.beginGame()
    f.stillborn()
    await f.bram.start()
    await f.sail(6_000)
    expect([f.bram.phase, f.host.peersBySlot.size]).toEqual([going ? 'playing' : 'lobby', 1])
    if (going) expect(f.bodies()).toBe(2)
  })
})

describe('Bram walks out of the wifi, and nobody has told Odile', () => {
  // He dials again after two seconds. After two seconds her phone gives his old wire up,
  // and says so, and says over everything he may have missed. If the berth is taken again
  // by then, the new ship hears all that, and thinks somebody has answered: "The host went
  // quiet...", he reads, for as long as he cares to stand there, with a green light over it.
  it.each([
    ['in the run', true],
    ['in the lobby', false],
  ])('%s: whenever in those two seconds it is, she has him back, and he has her', async (_, going) => {
    const ghosts: string[] = []
    for (let off = 0; off < 250; off += 10) {
      const f = await hatch(undefined, 60)
      await f.bram.start()
      await f.sail(1_000)
      if (going) f.host.beginGame()
      await vi.advanceTimersByTimeAsync(off) // she looks at the wire four times a second
      await f.sail(3_000)
      f.net.silent = true
      for (const pc of f.net.pcs) if (pc.localDescription?.type === 'answer') pc.close()
      f.hub.breakLines('client', { unseen: true })
      await f.sail(1_000)
      f.net.silent = false
      await f.sail(9_000)
      const tick = f.host.world?.tick
      const sees = !going || tick - f.bram.renderView().snapshot!.tick < 10
      if (!f.host.peersBySlot.has(1) || !sees || f.bram.phase !== (going ? 'playing' : 'lobby')) ghosts.push(`${off} ms: ${f.bram.phase}, on her list: ${f.host.peersBySlot.has(1)}, sees her: ${sees}`)
      await f.bram.close()
      await f.host.close()
    }
    expect(ghosts).toEqual([])
  })
})

describe('the line breaks while the phones still look for a way to each other', () => {
  it.each([
    ['for a moment', 0],
    ['for seven seconds', 7_000],
  ])('%s: nobody has to press anything, and the host sees one friend and not two', async (_, dead) => {
    const f = await hatch()
    f.net.blocked = true
    await f.bram.start()
    await f.sail(1_500)
    expect(f.read).toEqual([])
    f.hub.down = dead > 0 && 'client'
    f.hub.breakLines('client')
    await f.sail(dead)
    f.hub.down = false
    await f.sail(9_000)
    expect([f.read, f.host.peersBySlot.size, f.hub.count('client')]).toEqual([['lobby'], 1, 1])
    f.host.beginGame()
    await f.sail(1_000)
    expect([f.bram.phase, f.bodies()]).toEqual(['playing', 2])
  })
})

// Odile put her phone face down on the bunk to fetch the tea. Bram's knock lies in it,
// unread, and Bram has walked out of the wifi in the meantime.
describe("the host's phone sleeps, and the line breaks behind the knock", () => {
  const bunk = async (going = false, place?: KeptPlace) => {
    const f = await hatch(place)
    if (going) f.host.beginGame()
    await f.sail(300)
    f.asleep(true)
    await f.bram.start()
    await f.sail(6_000) // no direct link comes of it: nobody answers
    expect([f.read, f.line.peers()]).toEqual([[], ['host']])
    return f
  }

  it.each([
    ['for a moment', 0, false],
    ['for seven seconds', 7_000, false],
    ['for a moment, with the run going already', 0, true],
    ['for seven seconds, with the run going already', 7_000, true],
  ])('%s: they knock again, and are let in when she wakes', async (_, dead, going) => {
    const f = await bunk(going)
    f.hub.down = dead > 0 && 'client'
    f.hub.breakLines('client')
    await f.sail(100)
    expect(f.read).toEqual(['reconnecting'])
    await f.sail(dead)
    f.hub.down = false
    await f.sail(6_000)
    f.asleep(false)
    // She reads the old line's knock before the new one's, so there may be one more look.
    await f.sail(6_000)
    expect(f.read.at(-1)).toBe(going ? 'playing' : 'lobby')
    expect(f.read).not.toContain('ended')
    expect([f.host.peersBySlot.size, f.hub.count('client')]).toEqual([1, 1])
    if (!going) f.host.beginGame()
    await f.sail(1_000)
    expect([f.bram.phase, f.bodies()]).toEqual(['playing', 2])
  })

  it('three times over: one friend, one chair, one body', async () => {
    const f = await bunk()
    for (let i = 0; i < 3; i++) {
      f.hub.breakLines('client')
      await f.sail(5_000)
    }
    f.asleep(false)
    await f.sail(6_000)
    expect([f.bram.phase, f.host.lobbyPlayers().map((p) => p.name), f.hub.count('client')]).toEqual(['lobby', ['Odile', 'Bram'], 1])
    f.host.beginGame()
    await f.sail(1_000)
    expect([f.bram.phase, f.bodies()]).toEqual(['playing', 2])
  })

  it('it is her line that breaks: they wait for her, and she finds them there', async () => {
    const f = await bunk()
    f.hub.breakLines('host')
    await f.sail(100)
    expect([f.read, f.bram.lineWords()]).toEqual([['reconnecting'], HOST_OUT])
    f.asleep(false)
    await f.sail(9_000)
    expect([f.bram.phase, f.host.peersBySlot.size]).toEqual(['lobby', 1])
  })

  it('somebody who comes back to the run still asks for their own body', async () => {
    let ticket: Ticket | undefined
    const place = { get ticket() { return ticket }, keep: (t: Ticket) => void (ticket = { slot: t.slot, token: t.token }), forget: () => void (ticket = undefined) }
    const f = await hatch(place)
    await f.bram.start()
    await f.sail(1_000)
    f.host.beginGame()
    await f.sail(3_000)
    const own = f.bram.renderView().self!.id
    // The page is opened anew, with the ticket still in its pocket.
    f.hub.breakLines('client')
    f.asleep(true)
    const again = f.another(place)
    await again.start()
    await f.sail(6_000, again)
    f.hub.breakLines('client')
    await f.sail(5_000, again)
    f.asleep(false)
    await f.sail(6_000, again)
    expect([again.phase, again.renderView().self?.id, f.bodies()]).toEqual(['playing', own, 2])
  })

  it('with a ticket from another evening: it opens nothing, and is one body all the same', async () => {
    const place = { ticket: { slot: 3, token: 'long-ago' }, keep: () => {}, forget: () => {} }
    const f = await bunk(true, place)
    f.hub.breakLines('client')
    await f.sail(5_000)
    f.asleep(false)
    await f.sail(6_000)
    expect([f.bram.phase, f.bodies(), f.host.peersBySlot.size]).toEqual(['playing', 2, 1])
  })

  it('somebody else at the same hatch gets a body of their own', async () => {
    const f = await bunk(true)
    f.hub.down = 'client'
    f.hub.breakLines('client') // Bram is gone, and his knock is still unread
    await f.sail(1_000)
    f.hub.down = false
    const cleo = f.another()
    await cleo.start()
    f.asleep(false)
    await f.sail(1_500, cleo)
    expect([cleo.phase, f.bodies()]).toEqual(['playing', 3])
    await f.sail(6_000)
    expect([f.bram.phase, f.bodies()]).toEqual(['playing', 3])
    expect(f.bram.renderView().self!.id).not.toBe(cleo.renderView().self!.id)
  })

  it('no signal for good: it says so after a minute and a half, and dials no more', async () => {
    const f = await bunk()
    f.hub.down = 'client'
    f.hub.breakLines('client')
    await f.sail(80_000)
    expect(f.read).toEqual(['reconnecting'])
    await f.sail(40_000)
    expect([f.read, f.bram.hostLeft]).toEqual([['reconnecting', 'ended'], false])
    const dials = f.hub.dials.length
    f.hub.down = false
    await f.sail(30_000)
    expect(f.hub.dials.length).toBe(dials)
  })

  it('she hangs up on them: that is an answer, and nobody knocks a second time', async () => {
    const f = await bunk()
    const dials = f.hub.dials.length
    // An older game may hang up without a word that anybody hears.
    vi.spyOn(f.odile, 'sendPacket').mockResolvedValue(undefined)
    f.asleep(false)
    await f.sail(500)
    expect(f.read).toEqual([])
    await f.odile.drop(f.odile.peers()[0])
    await f.sail(20_000)
    expect([f.read, f.hub.dials.length]).toEqual([['ended'], dials])
  })

  it('she goes home: that is told, and nobody calls an empty room', async () => {
    const f = await bunk()
    f.asleep(false)
    const gone = f.odile.stop()
    await f.sail(5_000)
    await gone
    expect([f.read.at(-1), f.bram.hostLeft]).toEqual(['ended', true])
  })

  it('they press Back while it dials: she finds nobody at the hatch', async () => {
    const f = await bunk()
    f.hub.breakLines('client')
    await f.sail(500)
    const gone = f.bram.close()
    await f.sail(5_000)
    await gone
    f.asleep(false)
    await f.sail(5_000)
    expect([f.host.peersBySlot.size, f.hub.count('client'), f.read]).toEqual([0, 0, ['reconnecting']])
  })
})

// She reads the code out to the others in another app, and one of them wants to know
// what to bring. The hatch hears nothing of that. It takes her the better part of a minute.
describe('the host is in another app when the knock comes', () => {
  const knock = async (going = false, place?: KeptPlace) => {
    const f = await hatch(place)
    if (going) f.host.beginGame()
    await f.sail(300)
    f.asleep(true)
    await f.bram.start()
    return f
  }

  it.each([
    [10_000, false],
    [30_000, false],
    [80_000, false],
    [10_000, true],
    [30_000, true],
    [80_000, true],
  ])('for %i ms (the run going already: %s): they wait, and are in when she is back', async (away, going) => {
    const f = await knock(going)
    await f.sail(away)
    expect(f.read).toEqual(away > 20_000 ? ['reconnecting'] : [])
    if (away > 20_000) expect(f.bram.lineWords()).toBe(HOST_BUSY)
    f.asleep(false)
    await f.sail(6_000)
    expect(f.read.at(-1)).toBe(going ? 'playing' : 'lobby')
    expect(f.host.peersBySlot.size).toBe(1)
    if (!going) f.host.beginGame()
    await f.sail(3_000)
    expect([f.bram.phase, f.bodies(), f.hub.count('client')]).toEqual(['playing', 2, 1])
    expect(f.host.world.tick - f.bram.renderView().snapshot!.tick).toBeLessThan(10)
  })

  it('does not dial again meanwhile: the line is good, and so is their place in the queue', async () => {
    const f = await knock()
    await f.sail(2_000)
    const dials = f.hub.dials.length
    await f.sail(80_000)
    expect(f.hub.dials.length).toBe(dials)
  })

  it.each([false, true])('longer than anyone waits (the run going already: %s): it says so once, and she finds nobody at the hatch', async (going) => {
    const f = await knock(going)
    await f.sail(130_000)
    expect(f.read).toEqual(['reconnecting', 'unreachable'])
    f.asleep(false)
    await f.sail(6_000)
    if (!going) f.host.beginGame()
    await f.sail(3_000)
    // Whoever reads that nobody answered has no body on board.
    expect([f.read, f.host.peersBySlot.size, f.hub.count('client'), f.bodies()]).toEqual([['reconnecting', 'unreachable'], 0, 0, 1])
  })

  it('and knocks again by hand: one body, their own', async () => {
    const f = await knock(true)
    await f.sail(130_000)
    f.asleep(false)
    await f.sail(1_000)
    const again = f.another()
    await again.start()
    await f.sail(6_000, again)
    expect([again.phase, f.bodies(), f.host.peersBySlot.size]).toEqual(['playing', 2, 1])
  })

  it.each([false, true])('they press Back after a while (the run going already: %s): no body is left standing at the hatch', async (going) => {
    const f = await knock(going)
    await f.sail(12_000)
    const gone = f.bram.close()
    await f.sail(2_000)
    await gone
    f.asleep(false)
    await f.sail(3_000)
    if (!going) f.host.beginGame()
    await f.sail(1_000)
    expect([f.read, f.host.peersBySlot.size, f.bodies(), f.host.lobbyPlayers().map((p) => p.name)]).toEqual([[], 0, 1, ['Odile']])
  })

  it('their own signal goes meanwhile: they read that, and then that she is away', async () => {
    const f = await knock()
    await f.sail(30_000)
    f.hub.down = 'client'
    f.hub.breakLines('client')
    await f.sail(4_000)
    expect(f.bram.lineWords()).toBe(LINK_COPY.online.reconnecting)
    f.hub.down = false
    await f.sail(12_000)
    expect(f.bram.lineWords()).toBe(HOST_BUSY)
    f.asleep(false)
    await f.sail(6_000)
    expect([f.bram.phase, f.host.peersBySlot.size]).toEqual(['lobby', 1])
  })

  it('her line breaks as well: they read that she dropped out, and are in when she is back', async () => {
    const f = await knock()
    await f.sail(30_000)
    f.hub.breakLines('host')
    await f.sail(200)
    expect(f.bram.lineWords()).toBe(HOST_OUT)
    f.asleep(false)
    await f.sail(12_000)
    expect([f.bram.phase, f.host.peersBySlot.size]).toEqual(['lobby', 1])
  })

  it('she goes home without looking: that is told', async () => {
    const f = await knock()
    await f.sail(30_000)
    f.asleep(false)
    const gone = f.odile.stop()
    await f.sail(5_000)
    await gone
    expect([f.read.at(-1), f.bram.hostLeft]).toEqual(['ended', true])
  })

  it('over the radio the host takes the call in person: a line that breaks there is an answer', async () => {
    let hear: Parameters<Transport['on']>[0] = () => {}
    const reconnect = vi.fn(async () => {})
    const radio: Transport = { role: 'client', medium: 'bluetooth', maxPacket: 180, start: async () => {}, stop: async () => {}, sendPacket: async () => {}, on: (h) => ((hear = h), () => {}), peers: () => ['host'], reconnect }
    const bram = new NetClientSession('Bram', still, radio)
    const read: string[] = []
    bram.onPhaseChange = (p) => read.push(p)
    await bram.start()
    hear({ type: 'peerConnected', peer: 'host' })
    await vi.advanceTimersByTimeAsync(3_000)
    hear({ type: 'peerDisconnected', peer: 'host', reason: 'error' })
    await vi.advanceTimersByTimeAsync(30_000)
    expect([read, reconnect.mock.calls.length]).toEqual([['ended'], 0])
  })

  it('from the lobby: whoever has waited a minute and a half for her is gone when she is back', async () => {
    const f = await hatch()
    f.net.blocked = true
    await f.bram.start()
    await f.sail(6_000)
    f.asleep(true)
    f.hub.breakLines('client')
    await f.sail(130_000)
    expect(f.read).toEqual(['lobby', 'reconnecting', 'ended'])
    f.asleep(false)
    await f.sail(6_000)
    f.host.beginGame()
    await f.sail(3_000)
    expect([f.read, f.host.peersBySlot.size, f.bodies()]).toEqual([['lobby', 'reconnecting', 'ended'], 0, 1])
  })
})

// The station counts its people every thirtieth of a second. Somebody who is taken off the
// list is off it, and is not one more who has fallen.
describe('nobody lives in this body any more', () => {
  const down = (host: NetHostSession) => {
    const odile = host.world.entities.find((e) => e.playerCtl?.playerId === 0)!
    odile.playerCtl!.downed = { bleedTicks: 30 * 5, reviveProgress: 0 }
    return odile
  }
  /** Two ways for a body to be left over: they never came in, or they went and stayed away. */
  const leftover = {
    'they went away before she had read the knock': async () => {
      const f = await hatch()
      f.host.beginGame()
      await f.sail(300)
      f.asleep(true)
      await f.bram.start()
      await f.sail(8_000)
      const gone = f.bram.close()
      await f.sail(1_000)
      await gone
      return { ...f, now: async () => f.asleep(false) }
    },
    'they have been gone for a minute and a half': async () => {
      const f = await hatch()
      f.host.beginGame()
      await f.bram.start()
      await f.sail(3_000)
      const gone = f.bram.close()
      await f.sail(500)
      await gone
      const { ghosts } = f.host as unknown as { ghosts: Map<number, { expiresAtTick: number }> }
      const last = ghosts.get(1)!.expiresAtTick
      while (f.host.world.tick < last - 1) f.host.tick()
      expect(f.bodies()).toBe(2)
      return { ...f, now: async () => {} }
    },
  }

  it.each(Object.keys(leftover) as (keyof typeof leftover)[])('%s, and she is down: she gets up by herself, and the run goes on', async (how) => {
    const f = await leftover[how]()
    const odile = down(f.host)
    await f.now()
    for (let i = 0; i < 30 * 8; i++) f.host.tick()
    expect([f.host.world.gameOver, !!odile.dead, odile.playerCtl!.downed, f.bodies()]).toEqual([false, false, undefined, 1])
  })

  // Not a rule somebody made up here: it has been so since there were seats to lose. Whether
  // a card ought to be left behind on the floor is a question for whoever owns the doors.
  it.each(Object.keys(leftover) as (keyof typeof leftover)[])('%s, with a keycard in their pocket: it goes where they go, as it always did', async (how) => {
    const f = await leftover[how]()
    const card = 'keycard.wing3.essence_lab'
    const pockets = () => f.host.world.entities.filter((e) => e.playerCtl).map((e) => [e.playerCtl!.playerId, e.loadout!.inventory.some((s) => s.itemId === card)])
    const onTheFloor = () => f.host.world.entities.filter((e) => e.pickup).map((e) => [e.id, e.pickup!.itemId, e.pickup!.qty])
    if (how === 'they have been gone for a minute and a half') {
      const bram = f.host.world.entities.find((e) => e.playerCtl?.playerId === 1)!
      bram.loadout!.inventory.push({ itemId: card, qty: 1 })
      bram.playerCtl!.cash = 40
      expect(pockets()).toEqual([[0, false], [1, true]])
    }
    const lying = onTheFloor()
    const cash = f.host.world.entities.find((e) => e.playerCtl?.playerId === 0)!.playerCtl!.cash
    await f.now()
    for (let i = 0; i < 5; i++) f.host.tick()
    expect(f.bodies()).toBe(1)
    expect(pockets()).toEqual([[0, false]])
    expect(onTheFloor()).toEqual(lying)
    expect(f.host.world.entities.find((e) => e.playerCtl?.playerId === 0)!.playerCtl!.cash).toBe(cash)
  })

  it.each(Object.keys(leftover) as (keyof typeof leftover)[])('%s, and she is on the stairs: she goes up alone', async (how) => {
    const f = await leftover[how]()
    const odile = f.host.world.entities.find((e) => e.playerCtl?.playerId === 0)!
    f.host.tick()
    f.host.world.mission.exitUnlocked = true
    await f.now()
    const { exit } = f.host.world.level
    odile.pos = { x: exit.x + 0.5, y: exit.y + 0.5 }
    odile.prevPos = { ...odile.pos }
    for (let i = 0; i < 3; i++) f.host.tick()
    expect([f.host.world.floor, f.bodies()]).toEqual([2, 1])
  })
})
