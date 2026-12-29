// Four friends and one thing that listens. One walks out of its sight, one drives into a
// tunnel, one shuts the app, one comes when it has long begun. Whatever it has learned by
// then, all of them read the same words over it as Odile, who hosts.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Entity } from '../game/entity'
import { spawnEcho } from '../game/systems/bosses'
import { applyDamage } from '../game/systems/combat'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { bossBar, latchBossId, latchEcho, type EchoSays } from '../ui/bossModel'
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

/** What the glass shows of a boss, folded over every frame as the screens do. */
const glass = (phone: { renderView: NetClientSession['renderView'] }) => {
  let id: number | undefined
  let says: EchoSays | undefined
  let reads: string | undefined
  return {
    look: (): void => {
      const view = phone.renderView()
      id = latchBossId(id, view.events)
      says = latchEcho(says, view.events)
      const bar = bossBar(view, id, 'Mireclaw Alpha', says)
      reads = bar ? `${bar.name}: ${bar.phaseLabel}` : undefined
    },
    reads: () => reads,
  }
}

const den = async (made = 500) => {
  let clock = 0
  const hub = new Hub(20)
  const still = { sample: () => emptyInput() }
  const dial = (role: 'host' | 'client') => {
    const line = new WsTransport(role, 'ECHO', 'ws://relay/ws', hub.connect)
    open.push(() => void line.stop())
    return line
  }
  const host = new NetHostSession(7, 'Odile', still, dial('host'), 'casual', () => clock, (seed, mode) => worldFromRows(walledRoom(90, 12), { seed, mode, hostile: false }))
  const crew = new Map<string, { phone: NetClientSession; glass: ReturnType<typeof glass> }>()
  const tickets = new Map<string, Ticket | undefined>()
  let words = { dull: [] } as EchoSays | undefined
  let each: () => void = () => {}
  const run = async (seconds: number): Promise<void> => {
    for (let t = 0; t < Math.round(seconds * 30); t++) {
      clock += 1000 / 30
      each()
      host.tick()
      words = latchEcho(words, host.world.events)
      for (const { phone, glass } of crew.values()) {
        phone.tick()
        glass.look()
      }
      await vi.advanceTimersByTimeAsync(t % 3 === 0 ? 34 : 33)
    }
  }
  const board = async (name: string, ticket?: Ticket): Promise<void> => {
    const phone = new NetClientSession(name, still, dial('client'), () => clock, { ticket, keep: (k) => void tickets.set(name, k), forget: () => void tickets.delete(name) })
    crew.set(name, { phone, glass: glass(phone) })
    void phone.start()
    await run(1)
  }
  void host.start()
  await vi.advanceTimersByTimeAsync(500)
  await board('Bram')
  await board('Cleo')
  host.beginGame()
  await run(1)
  host.world.nextId = made
  const bodyOf = (slot: number): Entity => host.world.entities.find((e) => e.playerCtl?.playerId === slot)!
  const stand = (slot: number, x: number): void => void Object.assign(bodyOf(slot), { pos: { x, y: 6.5 }, prevPos: { x, y: 6.5 } })
  const echo = spawnEcho(host.world, 14.5, 6.5)
  // It stands where it is, out of reach: this is about what it is heard to say.
  Object.assign(echo, { speed: 0, health: { hp: 1e6, max: 3000, iframes: 0 } })
  echo.ai!.summonAt = 1e9
  for (const slot of [0, 1, 2]) stand(slot, 8 + slot)
  host.world.hostile = true
  await run(1)
  return {
    host, hub, crew, tickets, run, board, stand, echo, bodyOf,
    /** What the host's own words come to. */
    hosts: () => `The Echo: ${bossBar({ entities: [echo], events: [] }, echo.id, '', words)!.phaseLabel}`,
    reads: (name: string) => crew.get(name)!.glass.reads(),
    shootIt: (on: boolean) => {
      each = on ? () => { echo.health!.iframes = 0; applyDamage(host.world, echo, 60, 0, 0, 0, 1) } : () => {}
    },
    leave: (name: string) => {
      void (crew.get(name)!.phone as unknown as { transport: WsTransport }).transport.stop()
      crew.delete(name)
    },
  }
}

const QUIET = 'The Echo: IT LEARNS WHAT HITS IT'
const DULL = 'The Echo: USED TO BULLETS: MAKE IT STRIKE'

describe('they all read the same words', () => {
  for (const made of [500, LAST_BADGE + 40])
    it(`from the first shot on, when it is number ${made}`, async () => {
      const n = await den(made)
      expect([n.hosts(), n.reads('Bram'), n.reads('Cleo')]).toEqual([QUIET, QUIET, QUIET])
      n.shootIt(true)
      await n.run(3)
      expect([n.hosts(), n.reads('Bram'), n.reads('Cleo')]).toEqual([DULL, DULL, DULL])
      n.shootIt(false)
      await n.run(12)
      expect([n.hosts(), n.reads('Bram'), n.reads('Cleo')]).toEqual([QUIET, QUIET, QUIET])
    })

  it('Bram walks out of its sight while it learns, and back', async () => {
    const n = await den()
    n.stand(1, 85)
    await n.run(1)
    expect(n.reads('Bram'), 'he does not see it').toBeUndefined()
    n.shootIt(true)
    await n.run(3)
    n.stand(1, 9)
    await n.run(1)
    expect(n.reads('Bram')).toBe(DULL)
    // And away again while it forgets.
    n.stand(1, 85)
    n.shootIt(false)
    await n.run(12)
    n.stand(1, 9)
    await n.run(1)
    expect(n.reads('Bram')).toBe(QUIET)
  })

  it('Cleo drives into a tunnel while it learns, and into the next while it forgets', async () => {
    const n = await den()
    n.hub.breakLines('client')
    n.shootIt(true)
    await n.run(8)
    expect([n.reads('Bram'), n.reads('Cleo')]).toEqual([DULL, DULL])
    n.shootIt(false)
    n.hub.breakLines('client', { unseen: true })
    await n.run(25)
    expect([n.hosts(), n.reads('Bram'), n.reads('Cleo')]).toEqual([QUIET, QUIET, QUIET])
  })

  it('Bram shuts the app and opens it again; Tam comes for the end. At any moment of it', async () => {
    for (const quiet of [0, 6, 12]) {
      const n = await den()
      n.shootIt(true)
      await n.run(3)
      const ticket = n.tickets.get('Bram')
      n.leave('Bram')
      n.shootIt(false)
      await n.run(quiet)
      await n.board('Bram', ticket)
      await n.board('Tam')
      const tam = n.host.world.entities.filter((e) => e.playerCtl).length
      for (let slot = 0; slot < tam; slot++) n.stand(slot, 8 + slot)
      await n.run(1)
      expect([n.reads('Bram'), n.reads('Tam'), n.reads('Cleo')], `${quiet} s later`).toEqual([n.hosts(), n.hosts(), n.hosts()])
    }
  })

  it('it falls while Bram is away: nobody reads anything any more', async () => {
    const n = await den()
    n.shootIt(true)
    await n.run(2)
    n.stand(1, 85)
    n.shootIt(false)
    n.echo.dead = true
    await n.run(1)
    n.stand(1, 9)
    await n.run(1)
    expect([n.reads('Bram'), n.reads('Cleo')]).toEqual([undefined, undefined])
  })
})
