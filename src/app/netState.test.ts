import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import { decodeJson } from '../net/framing/codec'
import type { StateMsg } from '../net/protocol/messages'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { MsgType } from '../net/types'
import { WAITING_AFTER_TICKS } from './linkHealth'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

// Ines keeps the log of the station and reads it out twice a second. Nearly always it says
// what it said before, so now it is read when there is something new in it. And now and
// then all the same, for whoever had the kettle on.

let clock = 0
const still = { sample: () => emptyInput() }
const open: (() => void)[] = []

beforeEach(() => {
  vi.useFakeTimers()
  clock = 0
})
afterEach(() => {
  for (const close of open.splice(0)) close()
  vi.useRealTimers()
})

const watch = async () => {
  const hub = new Hub()
  const line = new WsTransport('host', 'LOGG', 'ws://relay/ws', hub.connect)
  open.push(() => void line.stop())
  const host = new NetHostSession(3, 'Ines', still, line, 'normal', () => clock)
  await host.start()
  const crew: NetClientSession[] = []
  const run = async (ticks: number): Promise<void> => {
    for (let t = 0; t < ticks; t++) {
      clock += 100 / 3
      host.tick()
      for (const f of crew) f.tick()
      await vi.advanceTimersByTimeAsync(t % 3 === 0 ? 34 : 33)
    }
  }
  for (const name of ['Gale', 'Tam']) {
    const wire = new WsTransport('client', 'LOGG', 'ws://relay/ws', hub.connect)
    const friend = new NetClientSession(name, still, wire, () => clock)
    await friend.start()
    open.push(() => void wire.stop())
    await vi.advanceTimersByTimeAsync(50)
    crew.push(friend)
  }
  host.beginGame()
  for (const e of host.world.entities) if (e.ai) e.dead = true
  await run(2)
  /** What each was told, and on which tick of the host. */
  const told = crew.map((): { tick: number; state: StateMsg }[] => [])
  let deaf: ((type: number) => boolean) | undefined
  ;[...host.peersBySlot.values()].forEach(({ queue }, i) => {
    const say = queue.queueReliable.bind(queue)
    queue.queueReliable = (msg, join) => {
      if (msg[0] === MsgType.State) told[i].push({ tick: host.world.tick, state: decodeJson<StateMsg>(msg) })
      if (!deaf?.(msg[0])) say(msg, join)
    }
    const show = queue.queueSnapshot.bind(queue)
    queue.queueSnapshot = (msg) => void (deaf?.(msg[0]) || show(msg))
  })
  /** On to a tick where the state of things has just been looked at. */
  const settled = async (): Promise<void> => {
    await run(45)
    await run(15 - (host.world.tick % 15))
    for (const t of told) t.length = 0
  }
  return { host, crew, run, told, settled, lose: (what: typeof deaf) => (deaf = what) }
}

describe('how the run stands is told when it has changed', () => {
  it('nothing happens for a minute: one letter in a second and a half to each', async () => {
    const { run, told, settled } = await watch()
    await settled()
    await run(1800)
    for (const t of told) {
      expect(t).toHaveLength(40)
      expect(t.slice(1).every((l, i) => l.tick - t[i].tick === 45)).toBe(true)
    }
  })

  it('something does: both know within half a second, and it is told once', async () => {
    const { host, crew, run, told, settled } = await watch()
    await settled()
    host.world.revivesLeft = 1
    await run(16)
    for (const t of told) expect(t.map((l) => l.state.revivesLeft)).toEqual([1])
    for (const f of crew) expect(f.renderView().revivesLeft).toBe(1)
    await run(28)
    for (const t of told) expect(t).toHaveLength(1)
  })

  it('changes every half second are told every half second', async () => {
    const { host, run, told, settled } = await watch()
    await settled()
    const [purse] = host.world.entities.flatMap((e) => e.playerCtl ?? [])
    for (let i = 1; i <= 10; i++) {
      purse.cash = i
      await run(15)
    }
    for (const t of told) expect(t.map((l) => l.state.huds[purse.playerId].cash)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  })

  it('one was told something in between that no longer holds: that one is told again, the other has nothing to hear', async () => {
    const { host, run, told, settled } = await watch()
    await settled()
    const gale = [...host.peersBySlot.values()][0]
    const ctl = host.world.byId.get(gale.entityId!)!.playerCtl!
    ctl.draft = { offer: ['ironLungs', 'thickHide'], until: host.world.tick + 900, cursor: 0 } as unknown as typeof ctl.draft
    host.tick()
    expect(told.map((t) => t.length)).toEqual([1, 0])
    delete ctl.draft
    await run(15)
    expect(told[0].at(-1)!.state.huds[ctl.playerId].draft).toBeUndefined()
    expect(told[1]).toHaveLength(0)
  })

  it('the letter with the news in it is lost: they know a second and a half later', async () => {
    const { host, crew, run, settled, lose } = await watch()
    await settled()
    host.world.revivesLeft = 1
    lose((type) => type === MsgType.State)
    await run(16)
    lose(undefined)
    expect(crew[0].renderView().revivesLeft).not.toBe(1)
    await run(45)
    for (const f of crew) expect(f.renderView().revivesLeft).toBe(1)
  })

  it('no picture comes through at all, and still nobody thinks the host has gone quiet', async () => {
    const { crew, run, settled, lose } = await watch()
    await settled()
    lose((type) => type === MsgType.Snapshot)
    let longest = 0
    for (let t = 0; t < 600; t++) {
      await run(1)
      for (const f of crew) longest = Math.max(longest, (f as unknown as { tickCount: number }).tickCount - (f as unknown as { hostSpokeAt: number }).hostSpokeAt)
    }
    expect(longest).toBeGreaterThan(30)
    expect(longest).toBeLessThan(WAITING_AFTER_TICKS - 10)
  })
})
