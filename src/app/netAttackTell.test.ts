import { describe, expect, it } from 'vitest'
import { NPCS } from '../game/data/npcs'
import type { Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { shownAttack } from '../game/systems/attackPhases'
import { emptyInput, type InputCmd } from '../game/types'
import type { InputSource } from '../input/input'
import type { PeerId, Transport, TransportEvent } from '../net/types'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

/**
 * A wind-up is only fair if the player it is aimed at can SEE it in time, and in
 * co-op that player may be on the far side of a radio. This drives the real
 * NetHostSession -> snapshot -> NetClientSession path over a link that holds
 * every packet `lag` ticks each way, and lets the joiner act on nothing but what
 * their own phone shows them.
 */


/** A two-ended link: whatever is sent now is delivered `lag` ticks later. */
const slowLink = (lag: number): { host: Transport; client: Transport; connect: () => void; tick: () => void } => {
  let now = 0
  const wire: { at: number; run: () => void }[] = []
  const handlers: Partial<Record<'host' | 'client', (e: TransportEvent) => void>> = {}
  const peer: PeerId = 'central-1'
  const end = (role: 'host' | 'client'): Transport => ({
    role,
    medium: 'local',
    maxPacket: 180,
    start: async () => {},
    stop: async () => {},
    sendPacket: (_p: PeerId, bytes: Uint8Array) => {
      const to = role === 'host' ? 'client' : 'host'
      const copy = bytes.slice()
      wire.push({ at: now + lag, run: () => handlers[to]?.({ type: 'data', peer: to === 'host' ? peer : 'host', bytes: copy }) })
      return Promise.resolve()
    },
    on: (h) => {
      handlers[role] = h
      return () => {}
    },
    peers: () => [role === 'host' ? peer : 'host'],
  })
  return {
    host: end('host'),
    client: end('client'),
    connect: () => {
      handlers.host?.({ type: 'peerConnected', peer })
      handlers.client?.({ type: 'peerConnected', peer: 'host' })
    },
    tick: () => {
      now++
      for (const m of wire.splice(0)) {
        if (m.at <= now) m.run()
        else wire.push(m)
      }
    },
  }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0))
}

interface Duel {
  host: NetHostSession
  bob: NetClientSession
  brute: Entity
  /** Bob's body on the host: the one that gets hit. */
  body: Entity
  /** The brute as Bob's phone has it. */
  seen: () => Entity | undefined
  step: (cmd?: Partial<InputCmd>) => Promise<void>
}

const duel = async (who: string, lag: number): Promise<Duel> => {
  const link = slowLink(lag)
  let cmd: Partial<InputCmd> = {}
  const pad: InputSource = { sample: () => ({ ...emptyInput(), ...cmd }) }
  const host = new NetHostSession(4242, 'Alice', { sample: () => emptyInput() }, link.host)
  const bob = new NetClientSession('Bob', pad, link.client)
  await host.start()
  await bob.start()
  link.connect()
  const settle = async (n: number): Promise<void> => {
    for (let i = 0; i < n; i++) {
      link.tick()
      await flush()
    }
  }
  await settle(12 + lag * 4)
  host.beginGame()
  await settle(12 + lag * 4)
  const w = host.world
  const body = w.byId.get(host.peersBySlot.get(1)!.entityId!)!
  // Nobody else in this fight, and Bob's spawn grace is over.
  for (const e of [...w.entities]) if (e.kind === 'npc') e.dead = true
  const alice = w.entities.find((e) => e.playerCtl?.playerId === 0)!
  const { x, y } = alice.pos
  body.health = { hp: 100, max: 100, iframes: 0 }
  const brute = spawnNpc(w, who, body.pos.x + 1.5, body.pos.y)
  alice.health!.iframes = 100_000
  alice.pos = { x, y: y + 6 }
  return {
    host,
    bob,
    brute,
    body,
    seen: () => bob.renderView().entities.find((e) => e.id === brute.id),
    step: async (c = {}) => {
      cmd = c
      host.tick()
      bob.tick()
      link.tick()
      await flush()
    },
  }
}

const commit = async (d: Duel): Promise<number> => {
  for (let i = 0; i < 120; i++) {
    await d.step()
    if (d.brute.ai!.attack?.phase === 'windup') return d.brute.ai!.attack.since
  }
  throw new Error('the brute never wound up')
}

describe.each(['brute', 'boss'])('a co-op client sees the wind-up in time to use it: %s', (who) => {
  const P = NPCS[who].attack!
  it('the tell shows within a snapshot of its start, then the blow, then the spent stand, then nothing', async () => {
    const d = await duel(who, 1)
    const s = await commit(d)
    const phases: (string | undefined)[] = []
    let first = -1
    for (let i = 0; i < 70; i++) {
      await d.step()
      const phase = d.seen() && shownAttack(d.seen()!)?.phase
      if (phase === 'windup' && first < 0) first = d.host.world.tick
      if (phases.at(-1) !== phase) phases.push(phase)
      if (phases.length > 1 && phase === undefined) break
    }
    expect(first - s).toBeLessThanOrEqual(6) // 10 Hz snapshots, plus the link
    // The live blow is six ticks and a snapshot is every three: it may show, or not.
    expect(phases.filter((p) => p !== undefined && p !== 'active').slice(0, 2)).toEqual(['windup', 'recover'])
    expect(d.seen()!.ai, 'the client never holds the AI state itself').toBeUndefined()
  })

  for (const lag of [1, 3]) {
    it(`Bob, ${Math.round((lag * 1000) / 30)} ms away each way, reacts 200 ms after his phone shows it and rolls clear`, async () => {
      const d = await duel(who, lag)
      await commit(d)
      let sawAt = -1
      const hp = d.body.health!.hp
      for (let i = 0; i < P.windup + P.active + 4; i++) {
        const a = d.seen() && shownAttack(d.seen()!)
        if (sawAt < 0 && a?.phase === 'windup') sawAt = i
        // 200 ms of nerves, then hold for the last beat of the tell as shown.
        const go = sawAt >= 0 && i >= sawAt + 6 && i <= sawAt + 12
        await d.step(go ? { moveY: 1, ...(i === sawAt + 11 ? { roll: true } : {}) } : {})
      }
      expect(sawAt, 'his phone showed it').toBeGreaterThanOrEqual(0)
      expect(d.body.health!.hp).toBe(hp)
    })
  }

  it('the control: Bob does nothing, and is hit', async () => {
    const d = await duel(who, 1)
    await commit(d)
    const hp = d.body.health!.hp
    for (let i = 0; i < P.windup + P.active + 2; i++) await d.step()
    expect(d.body.health!.hp).toBeLessThan(hp)
  })
})
