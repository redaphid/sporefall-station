// Ines is still emptying a magazine into the last warden when Tam takes the stairs, two
// rooms and one bad line away. The ring round her card is faint, then it is not, and she
// has learned to believe it.
//
// A real host and a real friend with a line in between. The host counts how long the
// friend's button has been still from the presses as they arrive; the friend's phone
// counts the same presses as they leave. What is held here is that a lit ring means it.

import { describe, expect, it } from 'vitest'
import type { DraftHand } from '../game/entity'
import { DRAFT_TICKS, floorDraftOffer, newDealPick } from '../game/systems/draft'
import { weaponStack } from '../game/systems/inventory'
import { emptyInput, type InputCmd } from '../game/types'
import { frameMessage } from '../net/framing/chunkedStream'
import { encodeInputBundle, readInput } from '../net/protocol/messages'
import { MsgType, type Transport, type TransportEvent } from '../net/types'
import { REST_TICKS } from './handRest'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

/** Each way, in 60ths of a second; what is lost is lost off the unreliable lane. */
interface Line {
  lag: number
  jitter: number
  loss: number
  /** From one time to another nothing gets through: what may not be lost comes after,
   * all at once, and the rest is gone. */
  dead?: [from: number, to: number]
  /** From one time to another only what may be lost is lost: words come, pictures do not. */
  blind?: [from: number, to: number]
  /** One of the two is from before letters said which cards they were for. */
  old?: boolean
}
const LINES: Record<string, Line> = {
  'a clean line': { lag: 1, jitter: 0, loss: 0 },
  'a bad line': { lag: 5, jitter: 5, loss: 0.08 },
  'a slow line': { lag: 9, jitter: 6, loss: 0 },
  'a terrible line': { lag: 3, jitter: 24, loss: 0.25 },
  'a bad line to a phone or a host of last week': { lag: 5, jitter: 5, loss: 0.08, old: true },
}
const SEED = 8401
const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r))
}

/** `thumb`: what the friend presses, by their own tick since the stairs. */
const stairs = async (line: Line, luck: number, thumb: (t: number, lit: () => boolean) => Partial<InputCmd>) => {
  let dice = luck * 7919
  const roll = (): number => (dice = (dice * 1664525 + 1013904223) >>> 0) / 2 ** 32
  let now = 0
  let t = -1
  let posted = 0
  const air: { at: number; n: number; up: boolean; e: TransportEvent }[] = []
  const last = [0, 0]
  let toHost: (e: TransportEvent) => void = () => {}
  let toFriend: (e: TransportEvent) => void = () => {}
  const unmarked = (letter: Uint8Array): Uint8Array => {
    if (letter[0] !== MsgType.Input) return letter
    const { records, heard } = readInput(letter)
    return encodeInputBundle(records.map(({ cmd, edges }) => ({ cmd, edges })), heard)
  }
  /** A letter that must not be lost goes in a frame of its own: two bytes of length, and it. */
  const old = (packet: Uint8Array, datagram: boolean): Uint8Array =>
    datagram ? unmarked(packet) : frameMessage(unmarked(packet.subarray(2)), 1200)[0]
  const post = (up: boolean, packet: Uint8Array, datagram: boolean): void => {
    const playing = t >= 0
    const bytes = up && line.old && playing ? old(packet, datagram) : packet
    const [from, to] = line.dead ?? [0, 0]
    const dead = playing && now >= from && now < to
    const [shut, open] = line.blind ?? [0, 0]
    if (datagram && playing && now >= shut && now < open) return
    if (datagram && playing && (dead || roll() < line.loss)) return
    let at = (dead ? to : now) + (playing ? line.lag + Math.floor(roll() * (line.jitter + 1)) : 0)
    if (!datagram) at = last[+up] = Math.max(at, last[+up])
    air.push({ at, n: posted++, up, e: { type: 'data', peer: up ? 'friend' : 'host', bytes: bytes.slice(), datagram } })
  }
  const wire = (role: 'host' | 'client'): Transport => ({
    role,
    medium: 'online',
    maxPacket: 1200,
    start: async () => {},
    stop: async () => {},
    sendPacket: async (_p, bytes) => post(role === 'client', bytes, false),
    sendDatagram: (_p, bytes) => (post(role === 'client', bytes, true), true),
    on: (h) => {
      if (role === 'host') toHost = h
      else toFriend = h
      return () => {}
    },
    peers: () => [role === 'host' ? 'friend' : 'host'],
  })
  const deliver = async (): Promise<void> => {
    for (;;) {
      await settle()
      const due = air.filter((p) => p.at <= now).sort((a, b) => a.at - b.at || a.n - b.n)
      if (due.length === 0) return
      for (const p of due) {
        air.splice(air.indexOf(p), 1)
        ;(p.up ? toHost : toFriend)(p.e)
      }
    }
  }
  const host = new NetHostSession(SEED, 'Tam', { sample: emptyInput }, wire('host'), 'casual')
  /** What the friend sees: cards, and whether the ring round one is lit. */
  const cards = () => friend.peekView().self?.playerCtl?.draft
  const lit = (): boolean => !!cards() && !friend.peekView().restless?.includes(1)
  const friend = new NetClientSession('Ines', { sample: () => ({ ...emptyInput(), ...(t < 0 ? {} : thumb(t, lit)) }) }, wire('client'))
  await host.start()
  await friend.start()
  toHost({ type: 'peerConnected', peer: 'friend' })
  toFriend({ type: 'peerConnected', peer: 'host' })
  await deliver()
  host.beginGame()
  await deliver()
  for (let i = 0; i < 6; i++) {
    host.tick()
    await deliver()
    friend.tick()
    await deliver()
  }
  const { mission, level } = host.world
  mission.exitUnlocked = true
  Object.assign(host.self.pos, { x: level.exit.x + 0.5, y: level.exit.y + 0.5 })
  const body = host.world.byId.get(host.peersBySlot.get(1)!.entityId!)!
  const offers: DraftHand[] = []
  t = 0
  return {
    host,
    lit,
    cards,
    /** Whole ticks; the two clocks run half a tick apart. */
    play: async (ticks: number, each?: () => void): Promise<void> => {
      for (let i = 0; i < ticks; i++) {
        now++
        await deliver()
        friend.tick()
        t++
        each?.()
        now++
        host.tick()
        const { draft } = body.playerCtl!
        if (draft && draft.offer !== offers.at(-1)?.offer) offers.push({ ...draft })
        await deliver()
      }
    },
    hand: () => body.playerCtl!.draft,
    purse: (scrip = body.playerCtl!.cash) => (body.playerCtl!.cash = scrip),
    /** Every hand she was dealt. */
    offers,
    now: () => t,
    choosing: () => !!body.playerCtl!.draft,
    mods: () => (weaponStack(body)!.mods ?? []).map((m) => m.id),
  }
}

/** Ines hammers until `stop`, then lets go, and presses once when `when` says so. */
const letsGo = (stop: number, when: (sinceStop: number, lit: boolean) => boolean) => {
  let done = false
  return (t: number, lit: () => boolean): Partial<InputCmd> => {
    if (t < stop) return { attack: t % 4 < 2 }
    if (done || !when(t - stop, lit())) return {}
    done = true
    return { attack: true }
  }
}

describe.each(Object.entries(LINES))('the ring round a card, down %s', (_, line) => {
  const lucks = Array.from({ length: 14 }, (_x, i) => i + 1)

  it('lit, it means it: a press in the very tick it lights up takes the card', async () => {
    for (const luck of lucks) {
      const p = await stairs(line, luck, letsGo(20 + (luck % 7), (_s, lit) => lit))
      await p.play(100)
      expect(p.mods(), `luck ${luck}`).toEqual([floorDraftOffer(SEED, 1)[0]])
    }
  })

  it('it stays faint for as long as the button is hammered, and the cards stay', async () => {
    const p = await stairs(line, 3, letsGo(400, () => false))
    let seen = 0
    await p.play(400, () => {
      if (!p.cards()) return
      seen++
      expect(p.lit()).toBe(false)
    })
    expect(seen).toBeGreaterThan(350)
    expect(p.choosing()).toBe(true)
  })

  it('a press well before it lights takes nothing, and puts it off', async () => {
    for (const luck of lucks.slice(0, 8)) {
      const p = await stairs(line, luck, letsGo(40, (since) => since === 8))
      await p.play(48 + REST_TICKS)
      expect(p.lit(), 'the count began again').toBe(false)
      await p.play(20)
      expect(p.lit()).toBe(true)
      expect(p.mods()).toEqual([])
    }
  })
})

describe('the ring round a card', () => {
  it('to hands that were still, lights up by itself soon after the cards', async () => {
    const p = await stairs(LINES['a clean line'], 1, () => ({}))
    let up = 0
    await p.play(60, () => void (p.cards() && !p.lit() && up++))
    expect(p.lit()).toBe(true)
    expect(up).toBeGreaterThanOrEqual(REST_TICKS)
    expect(up).toBeLessThanOrEqual(REST_TICKS + 5)
  })

  it('is not lit already for the next hand because it was for the last', async () => {
    const p = await stairs(LINES['a clean line'], 1, () => ({}))
    await p.play(60)
    expect(p.lit()).toBe(true)
    const { mission, level } = p.host.world
    const first = p.cards()!.until
    mission.exitUnlocked = true
    // Tam has taken a card, and takes the next stairs too, with Ines still reading.
    delete p.host.self.playerCtl!.draft
    Object.assign(p.host.self.pos, { x: level.exit.x + 0.5, y: level.exit.y + 0.5 })
    let fresh: boolean | undefined
    await p.play(30, () => {
      if (p.cards() && p.cards()!.until !== first) fresh ??= p.lit()
    })
    expect(fresh).toBe(false)
  })

  it('says nothing about anybody once the card is taken, or with no cards at all', async () => {
    const p = await stairs(LINES['a clean line'], 1, letsGo(0, (_s, lit) => lit))
    await p.play(80)
    expect(p.choosing()).toBe(false)
    expect(p.cards()).toBeUndefined()
    expect(p.host.peekView().restless).not.toContain(1)
  })

  it('nobody presses for twenty seconds: lit to the end, and a card all the same', async () => {
    const p = await stairs(LINES['a bad line'], 5, () => ({}))
    await p.play(DRAFT_TICKS - 20)
    expect(p.lit()).toBe(true)
    await p.play(40)
    expect(p.mods()).toHaveLength(1)
  })
})

// The line goes in the last fight, and comes back twenty steps further up. Ines has been
// on the trigger all the while. The station has laid three cards in front of her and has
// watched her hand lie still, for that is how a hand looks that nobody hears.
describe('cards that came while nobody heard them', () => {
  /** Dead from just before the stairs, for so many 60ths of a second. */
  const gone = (ticks: number, lag = 3): Line => ({ lag, jitter: 2, loss: 0, dead: [0, ticks] })
  const hammering = (t: number): Partial<InputCmd> => ({ attack: t % 4 < 2, moveX: t % 40 < 20 ? 1 : -1 })

  it.each([30, 60, 90, 130, 200, 400, 900])('a thumb still going takes none of them: silent for %i', async (ticks) => {
    for (const luck of [1, 2, 3]) {
      const p = await stairs(gone(ticks), luck, hammering)
      await p.play(Math.floor(ticks / 2) + 60)
      expect(p.choosing(), `luck ${luck}`).toBe(true)
      expect(p.mods()).toEqual([])
      expect(p.lit()).toBe(false)
    }
  })

  it.each(['attack', 'interact'] as const)('nor does one press of %s on its way when the line went', async (button) => {
    for (const at of [0, 2, 5, 9, 14, 40, 63, 64, 65, 66, 67, 68]) {
      const p = await stairs(gone(130), 2, (t) => ({ [button]: t === at }))
      await p.play(90)
      expect(p.mods(), `pressed at ${at}`).toEqual([])
    }
  })

  it('nor does a rested thumb that comes down as they come up: she has read nothing', async () => {
    for (const ticks of [40, 70, 100, 160]) {
      let presses = 0
      const p = await stairs({ lag: 2, jitter: 0, loss: 0, blind: [0, ticks] }, 1, () => ({ attack: !!p.cards() && presses++ < 2 }))
      await p.play(Math.floor(ticks / 2) + 12)
      expect(presses, 'they came up').toBeGreaterThan(1)
      expect(p.mods(), `pictures again after ${ticks}`).toEqual([])
      expect(p.lit()).toBe(false)
    }
  })

  it('she let go while the line hung: the station never saw it, and her press counts', async () => {
    for (const from of [60, 62, 64, 66, 68, 70, 72, 74]) {
      const line: Line = { lag: 2, jitter: 0, loss: 0, dead: [from, from + 70] }
      const p = await stairs(line, 1, (t) => ({ attack: t < 40 ? t % 4 < 2 : t > from / 2 + 37 }))
      await p.play(100)
      expect(p.mods(), `dead from ${from}`).toHaveLength(1)
    }
  })

  it('she reads them, lets go, and takes the one she wants', async () => {
    for (const luck of [1, 2, 3, 4, 5]) {
      const p = await stairs(gone(200), luck, (t, lit) => (t < 130 ? hammering(t) : letsGo(0, (_s, now) => now)(t, lit)))
      await p.play(170)
      expect(p.mods(), `luck ${luck}`).toHaveLength(1)
    }
  })

  it('her stick, still running from something, does not move the mark before she sees it', async () => {
    for (const luck of [1, 2, 3]) {
      const p = await stairs(gone(90, 9), luck, (t) => ({ moveX: t % 6 < 3 ? 1 : -1 }))
      const marked = new Set<number>()
      let steps = 0
      await p.play(120, () => {
        if (p.cards()) steps++
        else if (p.hand()) marked.add(p.hand()!.cursor)
      })
      expect(marked.size, `luck ${luck}`).toBe(1)
      expect(steps).toBeGreaterThan(20)
    }
  })

  it('and once she does see it, it moves at once, long before the button counts', async () => {
    let first: number | undefined
    const p = await stairs({ lag: 2, jitter: 0, loss: 0 }, 1, (t) => ({ moveX: first !== undefined && t - first < 3 ? 1 : 0 }))
    let faint = 0
    await p.play(40, () => {
      if (p.cards()) first ??= p.now()
      if (p.cards() && !p.lit() && p.hand()!.cursor === 1) faint++
    })
    expect(p.hand()!.cursor).toBe(1)
    expect(faint).toBeGreaterThan(3)
  })
})

describe('a finger on a card', () => {
  /** Ines taps the second card of the hand she sees, in her tick `at`. */
  const taps = (at: number) => (t: number): Partial<InputCmd> => (t === at ? { draftPick: 1 } : {})

  it.each([0, 1, 5, 9])('takes it, whatever the line, with the ring still faint (%i ticks of lag)', async (lag) => {
    const p = await stairs({ lag, jitter: 0, loss: 0 }, 1, taps(24))
    await p.play(50)
    expect(p.mods()).toEqual([floorDraftOffer(SEED, 1)[1]])
  })

  /** She reads one hand while Tam takes the next stairs. Her finger is on the second card
   * in her tick `at`, and what it may take is the second card of the hand she saw then. */
  it.each([
    ['a clean line', { lag: 1, jitter: 0, loss: 0 }],
    ['a slow line', { lag: 7, jitter: 0, loss: 0 }],
    ['a line that hangs just then', { lag: 4, jitter: 0, loss: 0, dead: [80, 200] }],
  ] as [string, Line][])('never takes the second of three others that came up on the way, down %s', async (_, line) => {
    let kept = 0
    for (let at = 34; at < 58; at++) {
      let saw: string[] | undefined
      const p = await stairs(line, 1, (t) => {
        if (t !== at) return {}
        saw = p.cards()?.offer
        return { draftPick: 1 }
      })
      await p.play(38)
      const { mission, level } = p.host.world
      await p.play(4)
      mission.exitUnlocked = true
      delete p.host.self.playerCtl!.draft
      Object.assign(p.host.self.pos, { x: level.exit.x + 0.5, y: level.exit.y + 0.5 })
      const first = floorDraftOffer(SEED, 1)
      const second = floorDraftOffer(SEED, 2)
      await p.play(100)
      // One card of the first hand, by her finger or by the stairs. And one of the second
      // only if that is where the finger was.
      expect(p.mods().length, `a tap at ${at}`).toBe(saw && saw[0] === second[0] ? 2 : 1)
      if (p.mods().includes(first[1])) kept++
    }
    expect(kept, 'taps on the first hand still land').toBeGreaterThan(2)
  })
})

// The frog sells three others. Ines has the scrip on the counter when the line hangs, and
// thinks better of it: the second of the old three was not so bad.
describe('three others for scrip, and a line that hangs', () => {
  const pays = 30
  const evening = async (line: Line, then: (t: number, cards: () => DraftHand | undefined) => Partial<InputCmd>) => {
    const p = await stairs(line, 1, (t) => (t === pays ? { draftPick: newDealPick(p.cards()!) } : then(t, p.cards)))
    p.purse(1000)
    return p
  }
  /** The payment is on its way when it happens. */
  const hangs = (ticks: number): Line => ({ lag: 4, jitter: 0, loss: 0, dead: [2 * pays, 2 * pays + ticks] })

  it.each([20, 60, 120, 150, 240])('a tap on one of the old three takes none of the new: silent for %i', async (ticks) => {
    for (const later of [1, 2, 5, 8]) {
      const p = await evening(hangs(ticks), (t) => (t === pays + later ? { draftPick: 1 } : {}))
      await p.play(pays + ticks / 2 + 20)
      if (!p.hand()) {
        // Both in one letter: the last word counts, and no scrip has changed hands.
        expect([later, p.mods(), p.purse()]).toEqual([1, [floorDraftOffer(SEED, 1)[1]], 1000])
        continue
      }
      expect(p.hand(), `tapped ${later} later`).toMatchObject({ deals: 1 })
      expect(p.purse()).toBe(940)
      expect(p.hand()!.offer).not.toEqual(floorDraftOffer(SEED, 1))
      expect(p.mods()).toEqual([])
      expect(p.cards()).toMatchObject({ deals: 1, offer: p.hand()!.offer })
    }
  })

  it('nor does a press at the lit ring of the old three', async () => {
    for (const later of [1, 2, 5, 8]) {
      const p = await evening(hangs(120), (t) => ({ attack: t > pays + later && t < pays + later + 4 }))
      await p.play(pays + 90)
      expect(p.hand(), `pressed ${later} later`).toMatchObject({ deals: 1 })
      expect(p.mods()).toEqual([])
    }
  })

  it('and the frog is not paid by a thumb that comes down as the first three come up', async () => {
    for (const ticks of [40, 100, 160]) {
      let presses = 0
      const p = await stairs({ lag: 2, jitter: 0, loss: 0, blind: [0, ticks] }, 1, () => ({ special: !!p.cards() && presses++ < 2 }))
      p.purse(1000)
      await p.play(ticks / 2 + 12)
      expect(presses).toBeGreaterThan(1)
      expect([p.purse(), p.hand()!.deals ?? 0], `pictures again after ${ticks}`).toEqual([1000, 0])
    }
  })

  it('a second payment meant for the first deal buys no third', async () => {
    const p = await evening(hangs(80), (t) => (t === pays + 3 ? { draftPick: newDealPick({ deals: 0 }) } : {}))
    await p.play(pays + 70)
    expect(p.hand()).toMatchObject({ deals: 1 })
  })

  it('the new three, once seen, are to be had as ever: by finger, and by button when it is lit', async () => {
    for (const how of [{ draftPick: 1 }, { attack: true }]) {
      let done = false
      const p = await evening(hangs(80), (_t, cards) => {
        if (done || cards()?.deals !== 1 || !p.lit()) return {}
        done = true
        return how
      })
      await p.play(pays + 80)
      const bought = p.offers.at(-1)!
      expect(p.mods()).toEqual([how.draftPick === 1 ? bought.offer[1] : bought.offer[bought.cursor]])
    }
  })
})
