// The station alarm over the co-op link: a guest's RenderView carries the host's
// level, and never an old floor's or an old run's. The host has always sent it
// (StateMsg.alarm); nothing read it, so nothing had checked it either.

import { describe, expect, it } from 'vitest'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import type { Transport, TransportEvent } from '../net/types'
import { NetClientSession } from './netClient'
import { netGuest } from './netGuestTestkit'
import { NetHostSession } from './netHost'

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0))
}

/** The host sends its state message every 15 ticks, so a guest is at most this
 * far behind. */
const STATE_LAG = 15

/** A host on a bare deck and a guest called Wren, who can lose her signal. */
const link = async () => {
  let toHost: (e: TransportEvent) => void = () => {}
  let toClient: (e: TransportEvent) => void = () => {}
  let peer = 'wren-1'
  let up = false
  const base = { medium: 'online' as const, maxPacket: 65536, start: async () => {}, stop: async () => {} }
  const hostT: Transport = {
    ...base,
    role: 'host',
    sendPacket: async (_p, bytes) => {
      if (up) toClient({ type: 'data', peer: 'host', bytes })
    },
    on: (h) => ((toHost = h), () => {}),
    peers: () => (up ? [peer] : []),
  }
  const clientT: Transport = {
    ...base,
    role: 'client',
    reconnect: async () => {},
    sendPacket: async (_p, bytes) => {
      if (up) toHost({ type: 'data', peer, bytes })
    },
    on: (h) => ((toClient = h), () => {}),
    peers: () => ['host'],
  }
  const still = { sample: () => emptyInput() }
  const host = new NetHostSession(9, 'Host', still, hostT, 'casual', () => 0, (seed, mode) =>
    worldFromRows(walledRoom(30, 10), { seed, mode, hostile: false }),
  )
  const wren = new NetClientSession('Wren', still, clientT)
  return {
    host,
    wren,
    seen: () => wren.renderView().alarm,
    connect: async (as = peer): Promise<void> => {
      peer = as
      up = true
      toHost({ type: 'peerConnected', peer })
      toClient({ type: 'peerConnected', peer: 'host' })
      await flush()
    },
    drop: async (): Promise<void> => {
      up = false
      toHost({ type: 'peerDisconnected', peer, reason: 'error' })
      toClient({ type: 'peerDisconnected', peer: 'host', reason: 'error' })
      await flush()
    },
    play: async (n: number): Promise<void> => {
      for (let i = 0; i < n; i++) {
        wren.tick()
        host.tick()
        await flush()
      }
    },
  }
}

const started = async () => {
  const l = await link()
  await l.connect()
  l.host.beginGame()
  await flush()
  await l.play(STATE_LAG)
  expect(l.wren.phase).toBe('playing')
  return l
}

describe('the host and its guest read the same alarm', () => {
  it('at every level, up and back to calm, within half a second', async () => {
    const l = await started()
    for (const alarm of [0, 1, 2, 3, 0, 3]) {
      l.host.world.alarm = alarm
      await l.play(STATE_LAG)
      expect(l.host.renderView().alarm).toBe(alarm)
      expect(l.seen()).toBe(alarm)
      expect(l.wren.peekView().alarm).toBe(alarm)
    }
  })

  it('a guest who joins in the middle of an alarm sees it', async () => {
    const l = await link()
    l.host.beginGame()
    l.host.world.alarm = 2
    for (let i = 0; i < 40; i++) l.host.tick()
    await l.connect()
    expect(l.wren.phase).toBe('playing')
    await l.play(STATE_LAG)
    expect(l.seen()).toBe(2)
  })

  it('a guest who drops keeps the last level, and catches up when the link does', async () => {
    const l = await started()
    l.host.world.alarm = 1
    await l.play(STATE_LAG)
    await l.drop()
    expect(l.wren.phase).toBe('reconnecting')
    l.host.world.alarm = 3
    await l.play(STATE_LAG)
    expect(l.seen()).toBe(1)
    await l.connect('wren-2')
    await l.play(STATE_LAG)
    expect(l.wren.phase).toBe('playing')
    expect(l.seen()).toBe(3)
  })
})

describe('an old alarm never leaks onto a calm floor', () => {
  it('a new floor is calm at once, and a late word from the last floor cannot raise it', async () => {
    const g = await netGuest()
    g.state({ alarm: 3 })
    expect(g.session.peekView().alarm).toBe(3)
    g.goDown()
    expect(g.session.peekView().alarm).toBe(0)
    g.state({ floor: 1, alarm: 3 })
    expect(g.session.peekView().alarm).toBe(0)
    g.state({ alarm: 1 })
    expect(g.session.peekView().alarm).toBe(1)
  })

  it('a new run is calm at once', async () => {
    const g = await netGuest()
    g.state({ alarm: 3 })
    g.startRun(1)
    expect(g.session.peekView().alarm).toBe(0)
  })
})
