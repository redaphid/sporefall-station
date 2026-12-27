// Bram is first in the airlock and has his boots on. The lift doors close on his
// signal, and by the time they open he has been sent home.
//
// He had a chair there, not a body, and nobody thought that worth keeping. Now a
// phone that was let in once calls again, from the airlock as from the run.
//
// Real sessions and the relay's own planner: a blink is a socket that closes.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { MAX_PLAYERS, MsgType } from '../net/types'
import type { KeptPlace, Ticket } from './keptPlace'
import { type ClientPhase, NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

let clock = 0
const still = { sample: () => emptyInput() }
const open: (() => void)[] = []

/** The lobby page runs no ticks. The run does. */
const run = async (ms: number, ...sessions: { tick: () => void }[]): Promise<void> => {
  for (let t = 0; t < ms; t += 100) {
    clock += 100
    for (const s of sessions) for (let i = 0; i < 3; i++) s.tick()
    await vi.advanceTimersByTimeAsync(100)
  }
}

const hosting = async (hub: Hub) => {
  const line = new WsTransport('host', 'AF98', 'ws://relay/ws', hub.connect)
  const host = new NetHostSession(3, 'Odile', still, line, 'normal', () => clock)
  await host.start()
  open.push(() => void line.stop())
  const lists: string[][] = []
  host.onLobbyChange = (players) => lists.push(players.map((p) => p.name))
  return Object.assign(host, {
    line,
    lists,
    names: () => host.lobbyPlayers().map((p) => `${p.slot} ${p.name}`),
    slots: () => host.world.entities.filter((e) => e.playerCtl && !e.dead).map((e) => e.playerCtl!.playerId).sort(),
  })
}

interface Kept {
  ticket?: Ticket
}

/** `tunnel` cuts the line and holds it cut until `daylight`. With `unnoticed` the
 * relay goes on believing in the old one, as it does when a phone changes networks. */
const phone = async (hub: Hub, name: string, kept: Kept = {}) => {
  let dark = false
  let cut: (unnoticed: boolean) => void = () => {}
  const line = new WsTransport('client', 'AF98', 'ws://relay/ws', (url) => {
    if (dark) throw new Error('no signal')
    const socket = hub.connect(url)
    cut = (unnoticed) => {
      if (!unnoticed) return socket.close()
      const { onclose } = socket
      Object.assign(socket, { onmessage: null, onclose: null, close: () => {}, send: () => {} })
      onclose?.({ code: 1006 })
    }
    return socket
  })
  const place: KeptPlace = {
    ticket: kept.ticket,
    keep: ({ slot, token }) => void (kept.ticket = { slot, token }),
    forget: () => void (kept.ticket = undefined),
  }
  const me = new NetClientSession(name, still, line, () => clock, place)
  const phases: ClientPhase[] = []
  me.onPhaseChange = (p) => phases.push(p)
  await me.start()
  open.push(() => void line.stop())
  await vi.advanceTimersByTimeAsync(50)
  return Object.assign(me, {
    kept,
    phases,
    tunnel: async (unnoticed = false) => {
      dark = true
      cut(unnoticed)
      await vi.advanceTimersByTimeAsync(0)
    },
    daylight: () => void (dark = false),
  })
}

beforeEach(() => {
  clock = 0
  vi.useFakeTimers()
})
afterEach(() => {
  for (const close of open.splice(0)) close()
  vi.useRealTimers()
})

describe('a line that blinks in the lobby', () => {
  it('comes back to the lobby, and into the run with the others', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    const cleo = await phone(hub, 'Cleo')
    await bram.tunnel()
    expect(bram.phase).toBe('reconnecting')
    expect(host.names()).toEqual(['0 Odile', '2 Cleo'])
    await run(5000)
    bram.daylight()
    await run(4000)
    expect(bram.phases).toEqual(['lobby', 'reconnecting', 'lobby'])
    expect(host.names()).toEqual(['0 Odile', '1 Bram', '2 Cleo'])

    host.beginGame()
    await run(1000, host, bram, cleo)
    expect([bram.phase, cleo.phase]).toEqual(['playing', 'playing'])
    expect(bram.renderView().self?.playerCtl?.playerId).toBe(1)
    expect(host.slots()).toEqual([0, 1, 2])
  })

  it('and it has the list of who else is there again', async () => {
    const hub = new Hub()
    await hosting(hub)
    const bram = await phone(hub, 'Bram')
    const heard: string[][] = []
    bram.onLobbyChange = ({ players }) => heard.push(players.map((p) => p.name))
    await bram.tunnel()
    await phone(hub, 'Cleo')
    bram.daylight()
    await run(4000)
    expect(heard.at(-1)?.sort()).toEqual(['Bram', 'Cleo', 'Odile'])
  })

  it('five times in a row, and leaves no empty chairs behind', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    for (let i = 0; i < 5; i++) {
      await bram.tunnel()
      await run(1000)
      bram.daylight()
      await run(4000)
      expect(bram.phase, `blink ${i}`).toBe('lobby')
      expect(host.names()).toEqual(['0 Odile', '1 Bram'])
    }
  })

  it('the whole room at once', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const friends = []
    for (let i = 1; i < MAX_PLAYERS; i++) friends.push(await phone(hub, `Friend ${i}`))
    for (const f of friends) await f.tunnel()
    expect(host.names()).toEqual(['0 Odile'])
    for (const f of friends) f.daylight()
    await run(5000)
    expect(friends.map((f) => f.phase)).toEqual(friends.map(() => 'lobby'))
    expect(new Set(friends.map((f) => f.slot)).size).toBe(MAX_PLAYERS - 1)
    host.beginGame()
    await run(500, host, ...friends)
    expect(friends.every((f) => f.phase === 'playing')).toBe(true)
  })

  it('a chair that went to somebody else in the meantime: another one', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    await bram.tunnel()
    await phone(hub, 'Cleo')
    expect(host.names()).toEqual(['0 Odile', '1 Cleo'])
    bram.daylight()
    await run(4000)
    expect(host.names()).toEqual(['0 Odile', '1 Cleo', '2 Bram'])
    host.beginGame()
    await run(500, host, bram)
    expect(bram.renderView().self?.playerCtl?.playerId).toBe(2)
  })

  it('a room that filled up while they were away says so', async () => {
    const hub = new Hub()
    await hosting(hub)
    const bram = await phone(hub, 'Bram')
    await bram.tunnel()
    for (let i = 1; i < MAX_PLAYERS; i++) await phone(hub, `Friend ${i}`)
    bram.daylight()
    await run(5000)
    expect(bram.phase).toBe('rejected')
    expect(bram.rejectReason).toBe('lobby full')
  })
})

describe('meanwhile, in the airlock', () => {
  it('somebody presses Start: they are let into the run that is going', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    await bram.tunnel()
    host.beginGame()
    await run(2000, host)
    expect(host.slots()).toEqual([0])
    bram.daylight()
    await run(4000, host, bram)
    expect(bram.phase).toBe('playing')
    expect(host.slots()).toEqual([0, 1])
    expect(bram.renderView().self?.playerCtl?.playerId).toBe(1)
    expect([...bram.renderView().level.tiles]).toEqual([...host.world.level.tiles])
  })

  it('the line goes between the start and the first step', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    const wire = host as unknown as { broadcastJson(type: number, payload: unknown): void }
    const say = wire.broadcastJson.bind(host)
    const goLost = vi.spyOn(wire, 'broadcastJson').mockImplementation((type, payload) => void (type === MsgType.Go || say(type, payload)))
    host.beginGame()
    await vi.advanceTimersByTimeAsync(0)
    goLost.mockRestore()
    expect(bram.phase).toBe('starting')
    await bram.tunnel()
    expect(bram.phase).toBe('reconnecting')
    bram.daylight()
    await run(4000, host, bram)
    expect(bram.phase).toBe('playing')
    expect(host.slots()).toEqual([0, 1])
  })

  it('the host packs up: that is said at once, or as soon as there is somebody to say it', async () => {
    for (const away of [false, true]) {
      const hub = new Hub()
      const host = await hosting(hub)
      const bram = await phone(hub, 'Bram')
      if (away) await bram.tunnel()
      await host.close()
      bram.daylight()
      await run(4000)
      expect(bram.phase, `away: ${away}`).toBe('ended')
      expect(bram.hostLeft).toBe(true)
    }
  })

  it('no signal for good: it stops trying, and says so', async () => {
    const hub = new Hub()
    await hosting(hub)
    const bram = await phone(hub, 'Bram')
    await bram.tunnel()
    await run(180_000)
    expect(bram.phases).toEqual(['lobby', 'reconnecting', 'ended'])
    expect(bram.hostLeft).toBe(false)
  })

  it('leaving while it looks is leaving', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    await bram.tunnel()
    const gone = bram.close()
    bram.daylight()
    await run(6000)
    await gone
    expect(host.names()).toEqual(['0 Odile'])
  })
})

describe('the relay has not noticed that the old line is dead', () => {
  it('one friend, one chair, one body', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    const cleo = await phone(hub, 'Cleo')
    await bram.tunnel(true)
    expect(host.names()).toEqual(['0 Odile', '1 Bram', '2 Cleo'])
    bram.daylight()
    await run(4000)
    expect(bram.phase).toBe('lobby')
    expect(host.names()).toEqual(['0 Odile', '1 Bram', '2 Cleo'])
    host.beginGame()
    await run(500, host, bram, cleo)
    expect(host.slots()).toEqual([0, 1, 2])
    expect(bram.phase).toBe('playing')
  })

  it('and nobody gets a chair by guessing', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    const other = await phone(hub, 'Bram', { ticket: { slot: 1, token: 'a good guess' } })
    await run(1000)
    expect([bram.phase, other.phase]).toEqual(['lobby', 'lobby'])
    expect(host.names()).toEqual(['0 Odile', '1 Bram', '2 Bram'])
  })

  it('once the run is over, a phone that still talks keeps its chair from a copy of its ticket', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    host.beginGame()
    await run(1000, host, bram)
    host.world.gameOver = true
    const copy = await phone(hub, 'Bram', { ticket: { ...bram.kept.ticket! } })
    await run(1000, host, bram, copy)
    expect(bram.phase).toBe('playing')
    expect(copy.phase).toBe('lobby')
  })
})
