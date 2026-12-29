// Bram (P2) dies at the west end of a long hall. Odile hosts from the middle (P1),
// Cleo (P3) is far out east. Somebody stands over each of them. What Bram's phone is
// told about all this, by a real host, to real guests, over one bad radio.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { frameMessage } from '../net/framing/chunkedStream'
import { encodeJson } from '../net/framing/codec'
import { decodeSnapshot } from '../net/protocol/messages'
import { MsgType, type Transport, type TransportEvent } from '../net/types'
import { NetClientSession } from './netClient'
import { NetHostSession, SNAPSHOT_ENTITY_CAP } from './netHost'

const still = { sample: () => emptyInput() }
const breathe = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r))
}

/** Bytes the radio carries in a tick, for everybody together. */
type Radio = () => number

const WEST = 10
const MIDDLE = 60
const EAST = 110

const hall = async (radio: Radio = () => Infinity, over: { seeded?: boolean } = {}) => {
  let toHost: (e: TransportEvent) => void = () => {}
  /** The air: one queue, whoever it is for. */
  const air: { bytes: number; land: () => void }[] = []
  let budget = 0
  /** Snapshots as they were sent to each guest, by slot. */
  const posted: Record<string, { tick: number; bytes: number; ids: number[]; struck: number[] }[]> = { '1': [], '2': [] }
  const guests: { session: NetClientSession; hear: (e: TransportEvent) => void }[] = []
  const line: Transport = {
    role: 'host',
    medium: 'bluetooth',
    maxPacket: 180,
    start: async () => {},
    stop: async () => {},
    sendPacket: (peer, bytes) =>
      new Promise((sent) => {
        const copy = bytes.slice()
        air.push({ bytes: copy.length, land: () => (guests[Number(peer) - 1].hear({ type: 'data', peer: 'host', bytes: copy }), sent()) })
      }),
    on: (h) => ((toHost = h), () => {}),
    peers: () => guests.map((_, i) => String(i + 1)),
  }
  const world = over.seeded ? undefined : () => worldFromRows(walledRoom(130, 12), { seed: 5 })
  const host = new NetHostSession(5, 'Odile', still, line, 'normal', undefined, world)
  await host.start()
  const land = async (): Promise<void> => {
    budget = Math.min(budget + radio(), 1e6)
    await breathe()
    while (air.length && air[0].bytes <= budget) {
      budget -= air[0].bytes
      air.shift()!.land()
      await breathe()
    }
    if (!air.length) budget = 0
  }
  for (const [i, name] of ['Bram', 'Cleo'].entries()) {
    const peer = String(i + 1)
    let hear: (e: TransportEvent) => void = () => {}
    const session = new NetClientSession(name, still, {
      role: 'client',
      medium: 'bluetooth',
      maxPacket: 180,
      start: async () => {},
      stop: async () => {},
      sendPacket: async (_, bytes) => toHost({ type: 'data', peer, bytes: bytes.slice() }),
      on: (h) => ((hear = h), () => {}),
      peers: () => ['host'],
    })
    guests.push({ session, hear: (e) => hear(e) })
    await session.start()
    toHost({ type: 'peerConnected', peer })
    hear({ type: 'peerConnected', peer: 'host' })
    for (let t = 0; t < 30; t++) await land()
    // From here on, note what is posted to them.
    const { queue } = host.peersBySlot.get(i + 1)!
    const queueSnapshot = queue.queueSnapshot.bind(queue)
    queue.queueSnapshot = (msg) => {
      const s = decodeSnapshot(msg)
      posted[peer].push({ tick: s.tick, bytes: msg.length, ids: s.entities.map((e) => e.id), struck: s.entities.filter((e) => e.struck).map((e) => e.id) })
      queueSnapshot(msg)
    }
  }
  host.beginGame()
  const [bram, cleo] = guests.map((g) => g.session)
  const w = host.world
  for (const e of w.entities) if (e.ai || (over.seeded && e.kind !== 'player')) e.dead = true
  const body = (slot: number): Entity => w.entities.find((e) => e.playerCtl?.playerId === slot)!
  const stand = (e: Entity, x: number, y = 6): Entity => {
    e.pos = { x, y }
    e.prevPos = { x, y }
    return e
  }
  const foe = (x: number, y = 4): Entity => {
    const e = spawnNpc(w, 'mutant', x, y)
    delete e.ai
    return e
  }
  if (!over.seeded) {
    stand(body(1), WEST)
    stand(body(0), MIDDLE)
    stand(body(2), EAST)
  }
  const run = async (ticks: number, each: () => void = () => {}): Promise<void> => {
    for (let t = 0; t < ticks; t++) {
      each()
      host.tick()
      bram.tick()
      cleo.tick()
      await land()
    }
  }
  /** Which bodies a phone has, players aside. */
  const sees = (who: NetClientSession): number[] => who.peekView().entities.filter((e) => !e.playerCtl).map((e) => e.id).sort((a, b) => a - b)
  const say = (peer: string, msg: Uint8Array): void => {
    for (const bytes of frameMessage(msg, 180)) toHost({ type: 'data', peer, bytes })
  }
  return { host, w, bram, cleo, body, stand, foe, run, sees, say, posted }
}

const three = async (...a: Parameters<typeof hall>) => {
  const h = await hall(...a)
  const [byBram, byOdile, byCleo] = [h.foe(WEST + 2), h.foe(MIDDLE + 2), h.foe(EAST + 2)].map((e) => e.id)
  await h.run(12)
  return { ...h, byBram, byOdile, byCleo }
}

describe('what the dead are shown', () => {
  it('who stands over them, for a while, and not a bare floor from the very moment they fall', async () => {
    const { body, bram, byBram, run, sees } = await three()
    expect(sees(bram)).toEqual([byBram])
    body(1).dead = true
    await run(3 * 30)
    expect(bram.peekView().self!.dead).toBe(true)
    expect(sees(bram)).toEqual([byBram])
    // With nobody asked for, that is all there is to it.
    await run(3 * 30)
    expect(sees(bram)).toEqual([])
    expect(bram.peekView().entities.filter((e) => e.playerCtl)).toHaveLength(2)
  })

  it('what is round the friend they ask for, and then round the next one', async () => {
    const { body, bram, byOdile, byCleo, run, sees } = await three()
    body(1).dead = true
    await run(6)
    await run(6, () => bram.watch(2))
    expect(sees(bram)).toEqual([byCleo])
    await run(6, () => bram.watch(0))
    expect(sees(bram)).toEqual([byOdile])
    // And it lasts, although nobody has died to renew it.
    await run(20 * 30, () => bram.watch(0))
    expect(sees(bram)).toEqual([byOdile])
  })

  it('and it walks with them', async () => {
    const { body, bram, byOdile, byCleo, run, sees, stand } = await three()
    body(1).dead = true
    await run(12, () => bram.watch(0))
    await run(6, () => {
      stand(body(0), EAST - 4)
      bram.watch(0)
    })
    expect(sees(bram)).toEqual([byCleo])
    expect(sees(bram)).not.toContain(byOdile)
  })

  it('the place where that friend fell, for as long as it takes to look at another', async () => {
    const { body, bram, byCleo, run, sees } = await three()
    body(1).dead = true
    await run(12, () => bram.watch(2))
    body(2).dead = true
    await run(3 * 30, () => bram.watch(2))
    expect(sees(bram)).toEqual([byCleo])
    await run(3 * 30, () => bram.watch(2))
    expect(sees(bram)).toEqual([])
  })

  it('but not that place on the next floor, where it is a hole in some other wall', async () => {
    const { host, body, bram, foe, run, sees, w } = await hall(undefined, { seeded: true })
    await run(12)
    body(1).dead = true
    await run(12, () => bram.watch(2))
    const at = { ...body(2).pos }
    body(2).dead = true
    await run(6, () => bram.watch(2))
    w.mission.exitUnlocked = true
    const e = body(0)
    e.pos = { x: w.level.exit.x + 0.5, y: w.level.exit.y + 0.5 }
    e.prevPos = { ...e.pos }
    // Nobody has told this phone's player whom to look at next.
    await run(1)
    expect(host.world.floor).toBe(2)
    for (const o of w.entities) if (!o.playerCtl) o.dead = true
    foe(at.x + 1, at.y)
    await run(30)
    expect(sees(bram)).toEqual([])
  })

  it('a new floor, with the friend who took the stairs, and nothing of the old one', async () => {
    const { host, w, body, bram, foe, run, sees } = await hall(undefined, { seeded: true })
    await run(12)
    body(1).dead = true
    await run(12, () => bram.watch(0))
    w.mission.exitUnlocked = true
    for (const slot of [0, 2]) {
      const e = body(slot)
      e.pos = { x: w.level.exit.x + 0.5, y: w.level.exit.y + 0.5 }
      e.prevPos = { ...e.pos }
    }
    await run(1, () => bram.watch(0))
    expect(host.world.floor).toBe(2)
    for (const e of w.entities) if (!e.playerCtl) e.dead = true
    const at = body(0).pos
    const near = foe(at.x + 1, at.y)
    await run(12, () => bram.watch(0))
    expect(bram.peekView().floor).toBe(2)
    expect(sees(bram)).toContain(near.id)
    expect(bram.peekView().self!.dead).toBeFalsy() // and out of the same lift
  })

  it('no more than anybody else: the most a snapshot holds, and the friend always in it', async () => {
    const { body, bram, foe, run, posted } = await three()
    for (let i = 0; i < 80; i++) foe(EAST - 12 + (i % 24), 1.5 + (i % 9))
    body(1).dead = true
    await run(30, () => bram.watch(2))
    const last = posted['1'].at(-1)!
    expect(last.ids).toHaveLength(SNAPSHOT_ENTITY_CAP)
    expect(last.ids).toContain(body(2).id)
    expect(last.bytes).toBeLessThanOrEqual(posted['2'].at(-1)!.bytes + 20)
  })
})

describe('who may ask', () => {
  it('not the living, who would be looking round a corner', async () => {
    const { bram, byBram, run, sees } = await three()
    await run(60, () => bram.watch(2))
    expect(sees(bram)).toEqual([byBram])
  })

  it('and what they asked while alive is not remembered for later', async () => {
    const { body, bram, byBram, run, sees } = await three()
    await run(6, () => bram.watch(2))
    body(1).dead = true
    await run(30)
    expect(sees(bram)).toEqual([byBram])
  })

  it('a phone that asks for nonsense gets its last look, and nobody else is the worse for it', async () => {
    const { body, bram, byBram, byCleo, cleo, host, run, say, sees } = await three()
    body(1).dead = true
    await run(6)
    for (const slot of [-1, 1, 8, 99, 1.5, '2', null, undefined, NaN, {}, [2]]) say('1', encodeJson(MsgType.Watch, { slot }))
    say('1', encodeJson(MsgType.Watch, null))
    say('1', new Uint8Array([MsgType.Watch, 0x7b, 0xff]))
    say('1', new Uint8Array([MsgType.Watch]))
    await run(30)
    expect(sees(bram)).toEqual([byBram])
    expect(sees(cleo)).toEqual([byCleo])
    expect(host.streamDesyncs).toBe(0)
    // And is believed when it makes sense again.
    await run(12, () => bram.watch(2))
    expect(sees(bram)).toEqual([byCleo])
  })

  it('a slot with nobody in it: players only, once the last look is over', async () => {
    const { body, bram, run, sees } = await three()
    body(1).dead = true
    await run(6 * 30, () => bram.watch(5))
    expect(sees(bram)).toEqual([])
    expect(bram.peekView().entities).toHaveLength(2)
  })

  it('a rule that stands them up again: their own eyes at the next snapshot, and the old wish forgotten', async () => {
    const { body, bram, byBram, byCleo, run, sees, w } = await three()
    const fallen = body(1)
    fallen.dead = true
    await run(12, () => bram.watch(2))
    expect(sees(bram)).toEqual([byCleo])
    fallen.dead = false
    w.entities.push(fallen)
    w.byId.set(fallen.id, fallen)
    await run(6)
    expect(bram.peekView().self!.dead).toBeFalsy()
    expect(sees(bram)).toEqual([byBram])
    fallen.dead = true
    await run(30)
    expect(sees(bram)).toEqual([byBram])
  })

  it('a new run starts with a clean slate', async () => {
    const { body, bram, host, run, posted } = await three()
    body(1).dead = true
    await run(12, () => bram.watch(2))
    host.restart()
    await run(12)
    const me = host.peersBySlot.get(1)!.entityId!
    expect(bram.peekView().self!.id).toBe(me)
    expect(bram.peekView().self!.dead).toBeFalsy()
    expect(posted['1'].at(-1)!.ids).toContain(me)
  })
})

describe('the asking', () => {
  it('is one small letter, and another only now and then', async () => {
    const { body, bram, host, run } = await three()
    body(1).dead = true
    await run(6)
    const asked: number[] = []
    const p = host.peersBySlot.get(1)!
    Object.defineProperty(p, 'watching', { get: () => asked.at(-1), set: (v: number | undefined) => void (v !== undefined && asked.push(v)), configurable: true })
    await run(10 * 30, () => bram.watch(2))
    expect(asked.length).toBeGreaterThanOrEqual(4)
    expect(asked.length).toBeLessThanOrEqual(6)
    await run(3, () => bram.watch(0))
    expect(asked.at(-1)).toBe(0)
    const n = asked.length
    await run(10 * 30, () => bram.watch(undefined))
    expect(asked).toHaveLength(n)
  })
})

describe('one radio for everybody', () => {
  /** Snapshots a second that left for each guest, with Bram dead and watching. */
  const rates = async (bytesATick: number) => {
    const h = await three(() => bytesATick)
    for (let i = 0; i < 30; i++) h.foe(EAST - 9 + (i % 18), 2 + (i % 8))
    h.body(1).dead = true
    const got = { bram: 0, cleo: 0 }
    const was = { bram: -1, cleo: -1 }
    await h.run(30, () => h.bram.watch(2))
    await h.run(20 * 30, () => {
      h.bram.watch(2)
      for (const [who, s] of [['bram', h.bram], ['cleo', h.cleo]] as const) {
        const { tick } = s.peekView().snapshot!
        if (tick !== was[who]) got[who]++
        was[who] = tick
      }
    })
    return { bram: got.bram / 20, cleo: got.cleo / 20 }
  }

  it('with room for all, a watcher is told as often as a player', async () => {
    const { bram, cleo } = await rates(2000)
    expect(cleo).toBeGreaterThan(9.5)
    expect(bram).toBeGreaterThan(9.5)
  })

  it('with too little, the living go first, and the seat still moves', async () => {
    const { bram, cleo } = await rates(140)
    expect(cleo).toBeGreaterThan(bram * 2)
    expect(bram).toBeGreaterThan(1)
  })

  it('on a line that is always full, the watcher has one turn in five', async () => {
    const h = await three(() => 30)
    for (let i = 0; i < 30; i++) h.foe(EAST - 9 + (i % 18), 2 + (i % 8))
    h.body(1).dead = true
    await h.run(60, () => h.bram.watch(2))
    for (const sent of Object.values(h.posted)) sent.length = 0
    await h.run(20 * 30, () => h.bram.watch(2))
    expect(h.posted['2'].length).toBeGreaterThan(190)
    expect(h.posted['1'].length / h.posted['2'].length).toBeCloseTo(1 / 5, 1)
  })

  it('a watcher who stood aside is still told of every blow', async () => {
    const h = await three(() => 140)
    const swinging = h.foe(EAST - 2)
    for (let i = 0; i < 30; i++) h.foe(EAST - 9 + (i % 18), 2 + (i % 8))
    h.body(1).dead = true
    await h.run(60, () => h.bram.watch(2))
    h.posted['1'].length = 0
    // One swing, in a tick that nobody is told of straight away.
    const { combat } = swinging
    combat!.cooldown = 0
    await h.run(1, () => h.bram.watch(2))
    combat!.cooldown = 40
    await h.run(45, () => h.bram.watch(2))
    expect(h.posted['1'].length).toBeGreaterThan(1)
    expect(h.posted['1'].some((s) => s.struck.includes(swinging.id))).toBe(true)
  })
})
