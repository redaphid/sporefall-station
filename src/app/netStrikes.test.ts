// A fight heard through a wall. The radio is slow and drops whole sentences,
// but nobody swings without it being said, once, as soon as there is breath.
// The host is the real session; the friends only keep notes.

import { describe, expect, it } from 'vitest'
import { spawnNpc } from '../game/populate'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type EntityId, type InputCmd } from '../game/types'
import type { World } from '../game/world'
import { frameMessage, StreamReader } from '../net/framing/chunkedStream'
import { encodeJson } from '../net/framing/codec'
import { decodeSnapshot } from '../net/protocol/messages'
import { MsgType, PROTOCOL_VERSION, type Transport, type TransportEvent } from '../net/types'
import { NetHostSession } from './netHost'

const settle = async (): Promise<void> => {
  for (let i = 0; i < 2; i++) await new Promise((r) => setImmediate(r))
}

/** One of everything that swings or shoots, too stubborn to die of it. */
const guardRoom = (): World => {
  const w = worldFromRows(walledRoom(20, 12), { seed: 5 })
  for (const [i, who] of (['mutant', 'acolyte', 'drowner', 'breacher', 'brute', 'gloamhound'] as const).entries()) spawnNpc(w, who, 12.5, 1.5 + i * 1.5)
  arm(w.entities.find((e) => e.archetype === 'mutant')!, 'scatterFunnel')
  return w
}

interface Link {
  /** Ticks each packet spends in the air, one at a time. 0: no waiting. */
  pace: number
  bytes?: number
  /** A second lane, open at tick `t`, that loses nothing. */
  datagrams?: (t: number) => boolean
}

interface Note {
  tick: number
  seen: Set<EntityId>
  struck: EntityId[]
}

/** A host with a friend on each of `links`, all triggers held, for `ticks`. */
const fight = async (links: Link[], ticks: number) => {
  let toHost: (e: TransportEvent) => void = () => {}
  let t = 0
  const friends = links.map((link) => {
    const notes: Note[] = []
    const late: number[] = []
    const hear = (msg: Uint8Array): void => {
      if (msg[0] !== MsgType.Snapshot) return
      const s = decodeSnapshot(msg)
      if (s.tick <= (notes.at(-1)?.tick ?? 0)) return void late.push(s.tick) // as netClient does
      notes.push({ tick: s.tick, seen: new Set(s.entities.map((e) => e.id)), struck: s.entities.filter((e) => e.struck).map((e) => e.id) })
    }
    return { link, notes, late, hear, reader: new StreamReader(), air: undefined as { until: number; land: () => void } | undefined }
  })
  const friend = (peer: string) => friends[Number(peer)]
  const transport: Transport = {
    role: 'host',
    medium: 'local',
    maxPacket: links[0].bytes ?? 180,
    start: async () => {},
    stop: async () => {},
    sendPacket: async (peer, bytes) => {
      const f = friend(peer)
      const copy = bytes.slice()
      if (f.link.pace > 0) await new Promise<void>((land) => (f.air = { until: t + f.link.pace, land }))
      f.reader.push(copy, f.hear)
    },
    sendDatagram: (peer, msg) => {
      const open = friend(peer).link.datagrams?.(t) ?? false
      if (open) friend(peer).hear(msg.slice())
      return open
    },
    on: (h) => {
      toHost = h
      return () => {}
    },
    peers: () => friends.map((_, i) => String(i)),
  }
  const trigger = { sample: (): InputCmd => ({ ...emptyInput(), attack: true, aimX: 1, aimY: 0 }) }
  const host = new NetHostSession(1, 'Host', trigger, transport, 'casual', undefined, guardRoom)
  const land = async (): Promise<void> => {
    await settle()
    for (const f of friends) {
      if (!f.air || f.air.until > t) continue
      const { land: down } = f.air
      f.air = undefined
      down()
    }
    await settle()
  }
  await host.start()
  for (const i of friends.keys()) {
    toHost({ type: 'peerConnected', peer: String(i) })
    for (const bytes of frameMessage(encodeJson(MsgType.Hello, { v: PROTOCOL_VERSION, name: `Friend ${i}` }), 180)) toHost({ type: 'data', peer: String(i), bytes })
  }
  for (; t < 60; t++) await land()
  host.beginGame()
  for (; t < 120; t++) await land()
  const blows: { id: EntityId; tick: number }[] = []
  const was = new Map<EntityId, number>()
  for (const end = t + ticks; t < end; t++) {
    for (const e of host.world.entities) if (e.health) e.health.hp = e.health.max
    host.tick()
    for (const e of host.world.entities) {
      if (!e.combat) continue
      if (e.combat.cooldown > (was.get(e.id) ?? Infinity)) blows.push({ id: e.id, tick: host.world.tick })
      was.set(e.id, e.combat.cooldown)
    }
    await land()
  }
  return { blows, notes: friends.map((f) => f.notes), late: friends.map((f) => f.late) }
}

/** The blows a friend was told of too late, twice, wrongly or not at all: each
 * must be in the first snapshot to land after it, and in no other. The dead are
 * in none, however well they swung. */
const amiss = (blows: readonly { id: EntityId; tick: number }[], notes: readonly Note[]): string[] => {
  const out: string[] = []
  let from = 0
  for (const { tick, seen, struck } of notes) {
    const due = new Set(blows.filter((b) => b.tick > from && b.tick <= tick).map((b) => b.id))
    for (const id of due) if (seen.has(id) && !struck.includes(id)) out.push(`${tick}: nothing of ${id}`)
    for (const id of struck) if (!due.has(id)) out.push(`${tick}: ${id} never did`)
    from = tick
  }
  return out
}

describe('who struck, over a link that cannot keep up', () => {
  it.each<[string, Link, number]>([
    ['a good link', { pace: 0 }, 195],
    ['Bluetooth, a little slow', { pace: 1 }, 100],
    ['two tabs', { pace: 2, bytes: 244 }, 60],
    ['a phone on its last legs', { pace: 9, bytes: 244 }, 6],
    ['Bluetooth that never agreed on a longer packet', { pace: 1, bytes: 20 }, 8],
  ])('%s: every blow in the first snapshot to land after it, and only there', async (_, link, atLeast) => {
    const { blows, notes } = await fight([link], 600)
    expect(notes[0].length).toBeGreaterThanOrEqual(atLeast)
    expect(blows.length).toBeGreaterThan(80)
    expect(amiss(blows, notes[0])).toEqual([])
  })

  it('ADVERSARIAL: a slow friend and a quick one are each told once, in their own time', async () => {
    const { blows, notes } = await fight([{ pace: 6 }, { pace: 0 }, { pace: 2 }], 600)
    expect(new Set(notes.map((n) => n.length)).size).toBe(3)
    for (const n of notes) expect(amiss(blows, n)).toEqual([])
  })

  it('ADVERSARIAL: a fast lane that opens and shuts, over a slow one', async () => {
    const { blows, notes, late } = await fight([{ pace: 5, datagrams: (t) => t % 40 < 13 }], 600)
    const wrong = amiss(blows, notes[0])
    expect(wrong.filter((w) => w.endsWith('never did'))).toEqual([])
    // What is in the air when the fast lane opens is overtaken, and lost with
    // all it had to say. Nothing else is: one at each opening, at the most.
    expect(late[0].length).toBeLessThanOrEqual(15)
    expect(new Set(wrong.map((w) => w.split(':')[0])).size).toBeLessThanOrEqual(late[0].length)
  })
})
