// @vitest-environment happy-dom
//
// The same station over a bad radio: one packet in the air at a time, twenty a
// second. A brawl in a crowded hall has something to tell every other tick, and
// each telling takes a packet, so they queue. The guest should still hear of
// them while they matter, and above all meet the boss while the boss is alive.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { spawnNpc } from '../game/populate'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, SIM_RATE, type SimEvent } from '../game/types'
import type { World } from '../game/world'
import type { InputSource } from '../input/input'
import { SendQueue } from '../net/channel/sendQueue'
import { decodeJson } from '../net/framing/codec'
import type { EventsMsg, StateMsg } from '../net/protocol/messages'
import { MsgType } from '../net/types'
import { BOSS_CARD_MS } from '../ui/bossModel'
import { coopRig, createLedger, ONCE_EACH, tally } from './earshotTestkit'
import type { RenderView } from './session'

afterEach(() => vi.restoreAllMocks())

/** Two browser tabs: 244 bytes a packet, 50 ms from one landing to the next. */
const TABS = { bytes: 244, pace: 3 }
/** Bluetooth that never agreed on a longer packet. */
const MTU_FLOOR = { bytes: 20, pace: 1 }

/** Two dozen settlers at their tables, who run about once it starts, and the
 * way down in the far corner. */
const hall = (seed: number): World => {
  const rows = walledRoom(30, 20)
  rows[18] = rows[18].replace(/\.#$/, 'E#')
  const w = worldFromRows(rows, { seed, hostile: false })
  for (let i = 0; i < 24; i++) spawnNpc(w, 'civilian', 3 + (i % 8) * 3, 3 + Math.floor(i / 8) * 6)
  return w
}

/** Walks in circles and shoots at whatever is nearest. */
const brawler = (view: () => Pick<RenderView, 'self' | 'entities'>, t = 0): InputSource => ({
  sample: () => {
    t++
    const { self, entities } = view()
    if (!self) return emptyInput()
    const away = (e: { pos: { x: number; y: number } }): number => Math.hypot(e.pos.x - self.pos.x, e.pos.y - self.pos.y)
    const foes = entities.filter((e) => e.archetype === 'mutant' && !e.dead).sort((a, b) => away(a) - away(b))
    const walk = { ...emptyInput(), moveX: Math.cos(t / 20), moveY: Math.sin(t / 20) }
    return foes.length ? { ...walk, attack: true, aimX: foes[0].pos.x - self.pos.x, aimY: foes[0].pos.y - self.pos.y } : walk
  },
})

interface Heard {
  ev: SimEvent
  /** When it happened, in seconds, and how many ticks later the guest heard. */
  at: number
  late: number
}

/** Two players in the hall, and mutants on them for as long as it lasts. */
const brawl = async (link = TABS, seed?: number) => {
  const rig = await coopRig({
    makeWorld: (own) => hall(seed ?? own),
    hostInput: brawler(() => rig.hostSession.renderView()),
    // The guest aims by the hall itself, not by their screen: how a phone draws
    // the fight must not decide how it goes, or how much there is to tell of it.
    guestInput: () => brawler(() => ({ self: rig.hostSession.world.entities.find((e) => e.playerCtl?.playerId === 1), entities: rig.hostSession.world.entities })),
    radio: link.bytes,
  })
  let now = 0
  const madeAt: number[] = []
  const heard: Heard[] = []
  const ears = createLedger()
  rig.host.readers.push(() => {
    while (madeAt.length < rig.sent.length) madeAt.push(now)
  })
  rig.guest.readers.push((view) => {
    const from = ears.heard.length
    ears.hear(view.events)
    view.events.forEach((ev, i) => {
      const made = madeAt[ears.heard[from + i]]
      heard.push({ ev, at: made / 60, late: (now - made) / 2 })
    })
  })
  const toMiddle = (): void => {
    for (const e of rig.hostSession.world.entities) if (e.playerCtl) e.pos = { x: 14 + e.playerCtl.playerId * 2, y: 10 }
  }
  toMiddle()
  const fight = (seconds: number, before: (second: number) => void = () => {}): Promise<void> =>
    rig.play({
      frames: seconds * 60,
      lag: () => link.pace - 1,
      before: (i) => {
        now++
        before(i / 60)
        const { world: w, self } = rig.hostSession
        for (const e of w.entities) if (e.playerCtl) e.health!.hp = 1_000_000
        if (i % 10 !== 0) return
        const mutants = w.entities.filter((e) => e.archetype === 'mutant' && !e.dead)
        const close = mutants.filter((e) => Math.hypot(e.pos.x - self.pos.x, e.pos.y - self.pos.y) < 6)
        if (close.length < 8 && mutants.length < 24) spawnNpc(w, 'mutant', self.pos.x + 1.5 * Math.cos(i), self.pos.y + 1.5 * Math.sin(i))
      },
    })
  /** Put a word in the host's outgoing post, or take one from the guest's. */
  const post = { sent: [] as Uint8Array[], landed: [] as Uint8Array[] }
  const guest = rig.guestSession as unknown as { onMessage(m: Uint8Array): void }
  const read = guest.onMessage.bind(guest)
  guest.onMessage = (m) => {
    if (m[0] !== MsgType.Snapshot) post.landed.push(m)
    read(m)
  }
  const { queue } = rig.hostSession.peersBySlot.get(1)!
  const queueReliable = queue.queueReliable.bind(queue)
  queue.queueReliable = (m, join) => {
    post.sent.push(m)
    queueReliable(m, join)
  }
  return { ...rig, heard, ears, fight, toMiddle, post }
}

/** From here on, no two messages share an envelope (until the mocks are restored). */
const sendEachAlone = (): void => {
  const { queueReliable } = SendQueue.prototype
  vi.spyOn(SendQueue.prototype, 'queueReliable').mockImplementation(function (this: SendQueue, m) {
    queueReliable.call(this, m)
  })
}

const worst = (heard: readonly Heard[]): number => Math.max(...heard.map((h) => h.late))
/** How late the news is that `share` of the rest came no later than. */
const lateness = (heard: readonly Heard[], share: number): number => heard.map((h) => h.late).sort((a, b) => a - b)[Math.floor(heard.length * share)]
const median = (heard: readonly Heard[]): number => lateness(heard, 0.5)

describe('a brawl over a slow radio', () => {
  /** A minute and a half's brawl on each of these seeds: everything heard, and
   * apart from the rest the first and the last twenty seconds of each. */
  const news = async (seeds: number): Promise<{ all: Heard[]; start: Heard[]; end: Heard[] }> => {
    const out = { all: [] as Heard[], start: [] as Heard[], end: [] as Heard[] }
    for (let seed = 1; seed <= seeds; seed++) {
      const { fight, sent, ears, heard } = await brawl(TABS, seed)
      await fight(90)
      expect(sent.length).toBeGreaterThan(1500)
      expect(tally(sent, ears), `brawl ${seed}`).toEqual(ONCE_EACH)
      expect(ears.heard, `brawl ${seed}`).toEqual([...sent])
      out.all.push(...heard)
      out.start.push(...heard.filter((h) => h.at < 20))
      out.end.push(...heard.filter((h) => h.at >= 70))
    }
    // One brawl may go quiet at the end; all of them together may not.
    expect(out.end.length).toBeGreaterThan(300 * seeds)
    return out
  }

  // One brawl's single worst moment is a toss of the dice, up to nine ticks
  // either way, so ten are judged together.
  it('is heard within a second, all of it, once, in order, and no later at the end than at the start', async () => {
    const { all, start, end } = await news(10)
    expect(lateness(all, 0.99), 'as good as always within a second').toBeLessThan(SIM_RATE)
    expect(worst(all), 'and never far over it').toBeLessThan(SIM_RATE * 1.5)
    expect(median(end)).toBeLessThanOrEqual(median(start) + 2)
    expect(lateness(end, 0.95)).toBeLessThanOrEqual(lateness(start, 0.95) + 3)
  }, 60_000)

  it('which takes the same: sent singly, it falls further behind the longer they fight', async () => {
    sendEachAlone()
    const { start, end } = await news(2)
    expect(median(end)).toBeGreaterThan(median(start) + 2 * SIM_RATE)
    expect(lateness(end, 0.95)).toBeGreaterThan(lateness(start, 0.95) + 2 * SIM_RATE)
  }, 60_000)

  /** How long the boss's name card stands on the host's own screen, in ticks. */
  const CARD = (BOSS_CARD_MS / 1000) * SIM_RATE
  /** A minute's brawl on each of these seeds, a boss walking in every eight
   * seconds: every name card, and how late the guest got it. */
  const cards = async (seeds: number): Promise<Heard[]> => {
    const all: Heard[] = []
    for (let seed = 1; seed <= seeds; seed++) {
      const { fight, ring, heard } = await brawl(TABS, seed)
      await fight(60, (s) => s % 8 === 7 && ring({ type: 'bossReveal', entityId: s, x: 9, y: 9, maxHp: 900 }))
      all.push(...heard.filter((h) => h.ev.type === 'bossReveal'))
    }
    expect(all).toHaveLength(7 * seeds)
    return all
  }

  it('shows both players the boss`s name card together, whichever brawl it walks in on', async () => {
    const seen = await cards(10)
    expect(median(seen), 'as a rule, within half a second of each other').toBeLessThanOrEqual(SIM_RATE / 2)
    expect(worst(seen), 'and always for at least half the time it stands there').toBeLessThan(CARD / 2)
  }, 60_000)

  it('which takes news that travels together: sent singly, the host`s card has gone before the guest`s comes', async () => {
    sendEachAlone()
    expect(median(await cards(2))).toBeGreaterThan(CARD)
  }, 60_000)

  it('on the smallest packets there are, leaves the snapshots their turns', async () => {
    const snapshots = async (): Promise<number> => {
      const { fight, guest, guestSession } = await brawl(MTU_FLOOR)
      const seen = new Set<number>()
      guest.readers.push(() => void seen.add((guestSession as unknown as { lastSnapTick: number }).lastSnapTick))
      await fight(60)
      return seen.size
    }
    const joining = await snapshots()
    sendEachAlone()
    const never = await snapshots()
    expect(never).toBeGreaterThan(20)
    expect(joining).toBeGreaterThanOrEqual(0.95 * never)
  }, 60_000)
})

describe('what waits together arrives in the order it was said', () => {
  /** What a message says, one entry per event, so a batch and its parts compare. */
  const told = (m: Uint8Array): unknown[] =>
    m[0] === MsgType.Events ? decodeJson<EventsMsg>(m).events : [{ type: m[0], says: decodeJson<unknown>(m) }]

  it('across State, stairs and a second run', async () => {
    const { fight, hostSession, post, toMiddle, ring, ears, sent } = await brawl()
    const bells = (s: number): void => void (s % 2 === 0 && ring({ type: 'powerCut', wing: `second ${s}`, byId: 1 }))
    await fight(20, (s) => {
      bells(s)
      if (s !== 15.2) return // between two State messages
      expect(hostSession.world.floor).toBe(1)
      const { world } = hostSession
      world.alarm = 0
      delete world.mission.lockdownTick // the shooting sealed the stairs
      hostSession.self.pos = { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 }
    })
    expect(hostSession.world.floor, 'down the stairs').toBe(2)
    hostSession.restart(99)
    toMiddle()
    await fight(20, bells)

    expect(post.landed.flatMap(told)).toEqual(post.sent.flatMap(told))
    expect(tally(sent, ears)).toEqual(ONCE_EACH)
    for (const kind of [MsgType.State, MsgType.Inventory, MsgType.GameStart, MsgType.Go]) expect(post.sent.map((m) => m[0])).toContain(kind)
    const [asked, came] = [post.sent, post.landed].map((ms) => ms.filter((m) => m[0] === MsgType.Events))
    expect(came.length, 'some of it did wait together').toBeLessThan(0.8 * asked.length)
    const stairs = (ms: Uint8Array[]): unknown[] => told(ms.find((m) => (told(m) as SimEvent[]).some((e) => e.type === 'floorChange'))!)
    expect(stairs(came)[0], 'nothing from upstairs rides down in the same envelope').toEqual(stairs(asked)[0])
  }, 60_000)

  it('State still lands between the ticks it was sent between', async () => {
    const { fight, post, hostSession } = await brawl()
    // It is said when it has changed, so somebody finds a coin at every step.
    await fight(20, () => void hostSession.self.playerCtl!.cash++)
    const states = post.landed.filter((m) => m[0] === MsgType.State).map((m) => decodeJson<StateMsg>(m))
    expect(states.length).toBeGreaterThan(30)
    const eventsBefore = (all: Uint8Array[]): number[] => {
      let n = 0
      return all.flatMap((m) => (m[0] === MsgType.State ? [n] : ((n += told(m).length), [])))
    }
    expect(eventsBefore(post.landed)).toEqual(eventsBefore(post.sent))
  }, 60_000)
})

describe('a friend who drops out of a brawl and comes back', () => {
  it('hears nothing the old radio still owed, and everything from then on', async () => {
    const { fight, drop, join, hostSession, guestSession, ears, sent } = await brawl()
    await fight(10)
    const { queue } = hostSession.peersBySlot.get(1)!
    let owed = 0
    while (owed < 2) {
      hostSession.tick()
      owed = (queue as unknown as { reliable: Uint8Array[] }).reliable.filter((m) => m[0] === MsgType.Events).length
    }
    const before = ears.heard.length
    await drop()
    hostSession.tick()
    const missed = sent.slice(before)
    expect(missed.length).toBeGreaterThanOrEqual(owed)
    await join()
    expect(guestSession.phase).toBe('playing')
    await fight(10)
    expect(sent.length).toBeGreaterThan(before + missed.length + 50)
    expect(tally(sent, ears)).toEqual({ lost: missed, doubled: [] })
  }, 60_000)
})
