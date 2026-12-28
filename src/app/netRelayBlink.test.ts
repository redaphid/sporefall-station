import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import type { InputSource } from '../input/input'
import { FakeRtcNet } from '../net/transport/fakeRtc'
import { RtcTransport, type RtcOptions } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { HOST_AWAY_MS, WsTransport } from '../net/transport/wsTransport'
import { HOST_OUT, LINK_COPY, linkChip } from './linkHealth'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

// The night ferry, somewhere without a mast. Odile hosts, Tam and Ines play. The relay
// is on the mainland, and the mainland has troubles of its own.
//
// Real sessions on the real transports, through the planner the relay runs.

const STEP = 1000 / 30
const walk: InputSource = { sample: () => ({ ...emptyInput(), moveX: 1 }) }
const stand: InputSource = { sample: () => emptyInput() }

beforeEach(() => void vi.useFakeTimers())
const open: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of open.splice(0)) void stop()
  await vi.advanceTimersByTimeAsync(1000)
  vi.useRealTimers()
})

const crossing = async ({ direct = true, start = true, guests = 1, oldRelay = false } = {}) => {
  const hub = new Hub(20, oldRelay)
  const net = new FakeRtcNet()
  net.blocked = !direct
  const rtc: RtcOptions = { makePeerConnection: net.makePeerConnection }
  const phone = (role: 'host' | 'client') => {
    const t = new RtcTransport(new WsTransport(role, 'room', 'ws://x/ws', hub.connect), rtc)
    open.push(() => t.stop())
    return t
  }
  const hostT = phone('host')
  const host = new NetHostSession(3, 'Odile', stand, hostT, 'casual', undefined, (seed, mode) => worldFromRows(walledRoom(40, 12), { seed, mode, hostile: false }))
  await host.start()
  const crew: { me: NetClientSession; line: RtcTransport; phases: string[] }[] = []
  const board = async (name: string) => {
    const line = phone('client')
    const me = new NetClientSession(name, walk, line)
    const phases: string[] = []
    me.onPhaseChange = (p) => phases.push(p)
    await me.start()
    const friend = { me, line, phases }
    crew.push(friend)
    return friend
  }
  const asleep = new Set<object>()
  /** Everybody plays on for so long. */
  const sail = async (ms: number, each?: () => void) => {
    for (let t = 0; t < ms; t += STEP) {
      if (!asleep.has(host)) host.tick()
      for (const { me } of crew) me.tick()
      each?.()
      await vi.advanceTimersByTimeAsync(STEP)
    }
  }
  for (const name of ['Tam', 'Ines'].slice(0, guests)) await board(name)
  await sail(4_000)
  if (start) {
    host.beginGame()
    await sail(2_000)
  }
  return { hub, net, host, hostT, crew, board, sail, asleep }
}

type Ferry = Awaited<ReturnType<typeof crossing>>
const outages: [string, (f: Ferry) => void][] = [
  ["the host's line breaks", (f) => f.hub.breakLines('host')],
  ["the host changes networks, and the relay counts the old line for ever", (f) => f.hub.breakLines('host', { unseen: true })],
  ["the guests' lines break", (f) => f.hub.breakLines('client')],
  [
    'the relay is started again, and is away for three seconds',
    (f) => {
      f.hub.restart()
      f.hub.down = true
      setTimeout(() => (f.hub.down = false), 3_000)
    },
  ],
]

describe('in the middle of a run on direct links', () => {
  it.each(outages)('%s: nobody notices anything', async (_, happen) => {
    const f = await crossing({ guests: 2 })
    const tick = f.host.world.tick
    happen(f)
    let worst = 0
    await f.sail(20_000, () => {
      for (const { me } of f.crew) worst = Math.max(worst, f.host.world.tick - me.renderView().snapshot!.tick)
    })
    for (const { me, phases } of f.crew) {
      expect(phases.at(-1)).toBe('playing')
      expect(phases).not.toContain('reconnecting')
      expect(me.linkStatus()).toMatchObject({ health: 'good', path: 'p2p', session: 'live' })
    }
    expect(worst).toBeLessThan(15) // no silence longer than half a second on anybody's screen
    expect(f.host.world.tick - tick).toBeGreaterThan(550)
    expect(f.host.peersBySlot.size).toBe(2)
    expect([f.hub.count('host'), f.hub.count('client')]).toEqual([1, 2])
  })

  it('a friend with the code gets in afterwards', async () => {
    const f = await crossing()
    f.hub.breakLines('host')
    await f.sail(2_000)
    const ines = await f.board('Ines')
    await f.sail(4_000)
    expect(ines.me.phase).toBe('playing')
    expect(f.host.peersBySlot.size).toBe(2)
  })
})

describe('in the middle of a run over the relay', () => {
  it.each(outages)('%s: a short wait, and on in the same body', async (_, happen) => {
    const f = await crossing({ direct: false, guests: 2 })
    const bodies = f.crew.map(({ me }) => f.host.peersBySlot.get(me.slot)!.entityId)
    expect(f.crew[0].me.linkStatus().path).toBe('relay')
    happen(f)
    await f.sail(15_000)
    for (const { me, phases } of f.crew) {
      expect(me.phase).toBe('playing')
      expect(phases).not.toContain('ended')
      expect(phases).not.toContain('rejected')
    }
    expect(f.crew.map(({ me }) => f.host.peersBySlot.get(me.slot)!.entityId)).toEqual(bodies)
    expect(f.host.world.entities.filter((e) => e.playerCtl)).toHaveLength(3)
  })
})

describe('in the lobby', () => {
  it('the code on the screen opens the door again within a second', async () => {
    const f = await crossing({ start: false, guests: 0 })
    f.hub.breakLines('host')
    await f.sail(600)
    const tam = await f.board('Tam')
    await f.sail(3_500)
    expect(tam.me.phase).toBe('lobby')
    expect(f.host.lobbyPlayers()).toHaveLength(2)
  })

  it('and until it does, the host is told, in the lobby and in the run', async () => {
    const f = await crossing({ guests: 1 })
    const told: boolean[] = []
    f.host.onRoomShut = (shut) => told.push(shut)
    f.hub.down = true
    f.hub.breakLines('host')
    await f.sail(1_500)
    expect([f.host.roomShut, told]).toEqual([false, []])
    await f.sail(1_000)
    expect([f.host.roomShut, told]).toEqual([true, [true]])
    expect(f.crew[0].me.phase).toBe('playing') // the two of them have no need of a room
    f.hub.down = false
    await f.sail(6_000)
    expect([f.host.roomShut, told]).toEqual([false, [true, false]])
  })

  it('whoever sits in it stays seated, and the run starts with them', async () => {
    const f = await crossing({ start: false, guests: 2 })
    f.hub.restart()
    await f.sail(6_000)
    expect(f.crew.map(({ me }) => me.phase)).toEqual(['lobby', 'lobby'])
    expect(f.host.lobbyPlayers()).toHaveLength(3)
    f.host.beginGame()
    await f.sail(2_000)
    expect(f.crew.map(({ me }) => me.phase)).toEqual(['playing', 'playing'])
  })
})

// Three chairs by the airlock and nothing to do but read the board over the door. It is
// all Tam has to go by, so it had better name the right phone. No ticks here: a lobby
// has none.
describe('what the board in the lobby says', () => {
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  const OURS = LINK_COPY.online.reconnecting
  const waiting = async () => {
    const f = await crossing({ start: false, direct: false })
    const { me, phases } = f.crew[0]
    const board: string[] = []
    const write = (line: string) => void (line !== board.at(-1) && board.push(line))
    me.onPhaseChange = (p) => {
      phases.push(p)
      write(p === 'reconnecting' ? me.lineWords() : p)
    }
    me.onLooking = () => write(me.lineWords())
    return { ...f, me, board }
  }

  it("the host's line breaks: that, and at once, and nothing about our own", async () => {
    const f = await waiting()
    f.hub.down = 'host'
    f.hub.breakLines('host')
    await wait(100)
    expect(f.board).toEqual([HOST_OUT])
    await wait(20_000)
    f.hub.down = false
    await wait(10_000)
    expect(f.board).toEqual([HOST_OUT, 'lobby'])
    expect(f.host.lobbyPlayers()).toHaveLength(2)
  })

  it('our own line breaks, at any moment, and the host is there: they are never blamed for it', async () => {
    for (let gone = 100; gone < 9_000; gone += 700) {
      const f = await waiting()
      f.hub.down = 'client'
      f.hub.breakLines('client')
      await wait(gone)
      f.hub.down = false
      await wait(9_000)
      expect(f.board, `${gone}`).toEqual([OURS, 'lobby'])
    }
  })

  it('we are back, and they went without a sound: ours first, then theirs, then it is over', async () => {
    const f = await waiting()
    f.hub.down = 'host'
    f.hub.breakLines('host', { unseen: true })
    f.net.silent = true
    f.hub.breakLines('client')
    await wait(1_500)
    expect(f.board).toEqual([OURS])
    await wait(8_000)
    expect(f.board).toEqual([OURS, HOST_OUT])
    await wait(70_000)
    expect(f.board).toEqual([OURS, HOST_OUT])
    await wait(20_000)
    expect(f.board).toEqual([OURS, HOST_OUT, 'ended'])
  })

  it('they are out, and then so are we: ours to look after again', async () => {
    const f = await waiting()
    f.hub.down = 'host'
    f.hub.breakLines('host')
    await wait(5_000)
    expect(f.board).toEqual([HOST_OUT])
    f.hub.down = true
    f.hub.breakLines('client')
    await wait(3_500)
    expect(f.board).toEqual([HOST_OUT, OURS])
    f.hub.down = 'host'
    await wait(12_000)
    expect(f.board).toEqual([HOST_OUT, OURS, HOST_OUT])
    f.hub.down = false
    await wait(15_000)
    expect(f.board.at(-1)).toBe('lobby')
  })
})

describe('the host is not coming back', () => {
  it.each([true, false])('left while the guest was out (direct: %s): the guest is told within seconds', async (direct) => {
    const f = await crossing({ direct })
    const [tam] = f.crew
    f.hub.breakLines('client')
    f.asleep.add(f.host)
    f.net.silent = true // the page went in the same breath: no goodbye got through
    void f.hostT.stop()
    await f.sail(6_000)
    expect(tam.me.phase).toBe('ended')
    expect(tam.me.hostLeft).toBe(true)
    expect(tam.me.menuTitle()).toBe('HOST LEFT')
  })

  it('closed the page: at once, as before', async () => {
    const f = await crossing()
    f.asleep.add(f.host)
    void f.hostT.stop()
    await f.sail(500)
    expect(f.crew[0].me.menuTitle()).toBe('HOST LEFT')
  })

  it('dropped out and stays out: a minute of waiting, said as it is, then the truth', async () => {
    const f = await crossing()
    const [tam] = f.crew
    f.asleep.add(f.host)
    f.hub.down = 'host'
    f.hub.breakLines('host')
    f.net.silent = true
    await f.sail(HOST_AWAY_MS / 2)
    expect(tam.me.phase).toBe('reconnecting')
    expect(tam.me.renderView().missionText).toBe(HOST_OUT)
    expect(linkChip(tam.me.linkStatus()).text).toBe('Waiting for host…')
    await f.sail(HOST_AWAY_MS / 2 + 3_000)
    expect(tam.me.menuTitle()).toBe('HOST LEFT')
  })

  it('whose line it is, is said by whoever knows: our own first, then the relay', async () => {
    const f = await crossing({ direct: false })
    const [tam] = f.crew
    const reads = () => tam.me.renderView().missionText
    f.hub.down = true
    f.hub.restart()
    await f.sail(3_000)
    expect(reads()).toBe(LINK_COPY.online.reconnecting) // nobody to ask: for all Tam knows it is this phone
    f.hub.down = 'host'
    await f.sail(6_000)
    expect(reads()).toBe(HOST_OUT)
    f.hub.down = 'client'
    f.hub.breakLines('client')
    await f.sail(3_000)
    expect(reads()).toBe(LINK_COPY.online.reconnecting)
    f.hub.down = false
    await f.sail(8_000)
    expect(tam.me.phase).toBe('playing')
    expect([HOST_OUT, LINK_COPY.online.reconnecting]).not.toContain(reads())
    expect(linkChip(tam.me.linkStatus()).text).toMatch(/Relay|P2P/)
  })

  it('is met at the door: nobody hangs up on them to dial again', async () => {
    // At every moment of the guest's own round of asking.
    for (let after = 0; after < 3_200; after += 400) {
      const f = await crossing({ direct: false })
      const [tam] = f.crew
      f.hub.down = 'host'
      f.hub.breakLines('host')
      await f.sail(2_100 + after)
      const dials = f.hub.dials.filter((d) => d.includes('role=client')).length
      f.hub.down = false
      let back = 0
      const read = new Set<string | undefined>()
      while (tam.me.phase !== 'playing' && back < 20_000) {
        read.add(tam.me.renderView().missionText)
        await f.sail(10)
        back += 10
      }
      expect([...read], `${after}: one line until it is over, not another one on the doorstep`).toEqual([HOST_OUT])
      expect(back, `${after}`).toBeLessThan(5_000 + 3_000 + 500) // the host's next dial, a try at a direct link, the Hello
      expect(f.hub.dials.filter((d) => d.includes('role=client')), `${after}`).toHaveLength(dials)
    }
  })

  it('the next silence is a new one, and nobody blames the host for it', async () => {
    const f = await crossing({ direct: false })
    const [tam] = f.crew
    f.hub.down = 'host'
    f.hub.breakLines('host')
    await f.sail(3_000)
    expect(tam.me.renderView().missionText).toBe(HOST_OUT)
    f.hub.down = false
    await f.sail(8_000)
    expect(tam.me.phase).toBe('playing')
    f.hub.deaf = true
    let first: string | undefined
    await f.sail(6_000, () => {
      if (tam.me.phase === 'reconnecting') first ??= tam.me.renderView().missionText
    })
    expect(first).toBe(LINK_COPY.online.reconnecting)
  })

  it('and one who is back after twenty seconds finds everybody where they were', async () => {
    const f = await crossing({ direct: false })
    const [tam] = f.crew
    const body = f.host.peersBySlot.get(tam.me.slot)!.entityId
    f.hub.down = true
    f.hub.breakLines('host')
    await f.sail(20_000)
    expect(tam.me.phase).toBe('reconnecting')
    f.hub.down = false
    await f.sail(12_000)
    expect(tam.me.phase).toBe('playing')
    expect(f.host.peersBySlot.get(tam.me.slot)!.entityId).toBe(body)
    expect(tam.phases).not.toContain('ended')
  })
})
