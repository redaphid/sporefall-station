// Ines is still emptying a magazine into the last warden when Tam takes the stairs, two
// rooms and one bad line away. The ring round her card is faint, then it is not, and she
// has learned to believe it.
//
// A real host and a real friend with a line in between. The host counts how long the
// friend's button has been still from the presses as they arrive; the friend's phone
// counts the same presses as they leave. What is held here is that a lit ring means it.

import { describe, expect, it } from 'vitest'
import { DRAFT_TICKS, floorDraftOffer } from '../game/systems/draft'
import { weaponStack } from '../game/systems/inventory'
import { emptyInput, type InputCmd } from '../game/types'
import type { Transport, TransportEvent } from '../net/types'
import { REST_TICKS } from './handRest'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

/** Each way, in 60ths of a second; what is lost is lost off the unreliable lane. */
interface Line {
  lag: number
  jitter: number
  loss: number
}
const LINES: Record<string, Line> = {
  'a clean line': { lag: 1, jitter: 0, loss: 0 },
  'a bad line': { lag: 5, jitter: 5, loss: 0.08 },
  'a slow line': { lag: 9, jitter: 6, loss: 0 },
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
  const post = (up: boolean, bytes: Uint8Array, datagram: boolean): void => {
    const playing = t >= 0
    if (datagram && playing && roll() < line.loss) return
    let at = now + (playing ? line.lag + Math.floor(roll() * (line.jitter + 1)) : 0)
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
        await deliver()
      }
    },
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
