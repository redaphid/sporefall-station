// Three hands at one table, and one of the players has last week's deck.

import { describe, expect, it } from 'vitest'
import { MODS } from '../game/data/mods'
import type { DraftHand } from '../game/entity'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import type { Transport, TransportEvent } from '../net/types'
import { CARDS_BEFORE, CARDS_KNOWN, dealKnown } from './knownCards'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

const hand = (...offer: string[]): DraftHand => ({ offer, cursor: 2, until: 600, held: 0 })

describe('a hand for a phone that does not know every card', () => {
  it('gets another in its place: known, and none of those that lie there', () => {
    const seen = new Set<string>()
    for (let seed = 0; seed < 300; seed++) {
      const h = hand('rapid', 'choke', 'tether')
      dealKnown(seed, h, CARDS_BEFORE)
      expect(h.offer.slice(0, 2)).toEqual(['rapid', 'choke'])
      expect(new Set(h.offer).size).toBe(3)
      expect(MODS[h.offer[2]].handsOnly).toBeFalsy()
      expect({ ...h, offer: 0 }, 'and the mark and the clock stay').toEqual({ ...hand(), offer: 0 })
      seen.add(h.offer[2])
    }
    expect(seen.size, 'not always the same one').toBeGreaterThan(8)
  })

  it('the same one for everybody at that table, however often it is looked at', () => {
    const [a, b] = [hand('rapid', 'choke', 'tether'), hand('rapid', 'choke', 'tether')]
    dealKnown(7, a, CARDS_BEFORE)
    for (let i = 0; i < 3; i++) dealKnown(7, b, CARDS_BEFORE)
    expect(b).toEqual(a)
  })

  it('leaves alone: hands it can show, phones that know them all, no hand, and whatever nonsense a phone says of itself', () => {
    for (const known of [CARDS_KNOWN, CARDS_KNOWN + 5, -1, NaN, 'many' as never, null as never, {} as never]) {
      const h = hand('rapid', 'choke', 'tether')
      dealKnown(7, h, known)
      if (known !== null) expect(h, String(known)).toEqual(hand('rapid', 'choke', 'tether'))
      expect(h.offer).toHaveLength(3)
    }
    const h = hand('rapid', 'choke', 'frost')
    dealKnown(7, h, CARDS_BEFORE)
    expect(h).toEqual(hand('rapid', 'choke', 'frost'))
    expect(() => dealKnown(7, undefined, CARDS_BEFORE)).not.toThrow()
    dealKnown(7, h, 0)
    expect(h.offer, 'nothing it knows: then as it is').toEqual(['rapid', 'choke', 'frost'])
  })
})

/** Odile at the table, a friend with the newest deck and one with last week's. */
const table = async () => {
  let toHost: (e: TransportEvent) => void = () => {}
  const ears = new Map<string, (e: TransportEvent) => void>()
  const host = new NetHostSession(1, 'Odile', { sample: emptyInput }, {
    role: 'host', medium: 'online', maxPacket: 65536,
    start: async () => {}, stop: async () => {},
    sendPacket: async (peer, bytes) => ears.get(peer)?.({ type: 'data', peer: 'host', bytes: bytes.slice() }),
    on: (h) => ((toHost = h), () => {}),
    peers: () => [...ears.keys()],
  } satisfies Transport, 'casual', undefined, () => worldFromRows(walledRoom(12, 10), { seed: 5 }))
  await host.start()
  const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)) }
  const join = async (peer: string, old: boolean) => {
    let hear: (e: TransportEvent) => void = () => {}
    let cmd: Partial<InputCmd> = {}
    const session = new NetClientSession(peer, { sample: () => ({ ...emptyInput(), ...cmd }) }, {
      role: 'client', medium: 'online', maxPacket: 65536,
      start: async () => {}, stop: async () => {}, reconnect: async () => {},
      // Last week's phone does not have the word: blanks in its place, and the letter is as long.
      sendPacket: async (_p, bytes) => {
        const said = [...bytes].map((b) => String.fromCharCode(b)).join('')
        const sent = old ? said.replace(/"deck":\d+,/, (w) => ' '.repeat(w.length)) : said
        toHost({ type: 'data', peer, bytes: Uint8Array.from(sent, (c) => c.charCodeAt(0)) })
      },
      on: (h) => ((hear = h), () => {}),
      peers: () => ['host'],
    } satisfies Transport)
    await session.start()
    ears.set(peer, (e) => hear(e))
    toHost({ type: 'peerConnected', peer })
    hear({ type: 'peerConnected', peer: 'host' })
    await settle()
    return { session, press: (c: Partial<InputCmd>) => (cmd = c) }
  }
  const crew = [await join('Ines', false), await join('Bram', true)]
  host.beginGame()
  const play = async (ticks: number) => {
    for (let i = 0; i < ticks; i++) {
      host.tick()
      for (const f of crew) f.session.tick()
      await settle()
      for (const f of crew) f.session.renderView()
    }
  }
  const body = (slot: number) => host.world.entities.find((e) => e.playerCtl?.playerId === slot)!
  const deal = (offer: string[], cursor: number, ticks: number) => {
    for (const slot of [0, 1, 2]) body(slot).playerCtl!.draft = { offer: [...offer], cursor, until: host.world.tick + ticks, held: 7 }
  }
  const mods = (slot: number) => body(slot).loadout!.inventory.flatMap((s) => s.mods ?? []).map((m) => m.id)
  return { host, crew, play, body, deal, mods }
}

describe('at the table', () => {
  it('the clock runs out with the mark on the new card: who knows it gets it, and Bram gets one that was on the phone', async () => {
    const { crew, play, body, deal, mods } = await table()
    await play(5)
    deal(['rapid', 'choke', 'tether'], 2, 40)
    await play(20)
    expect(body(0).playerCtl!.draft!.offer).toEqual(['rapid', 'choke', 'tether'])
    expect(body(1).playerCtl!.draft!.offer).toEqual(['rapid', 'choke', 'tether'])
    const { offer } = body(2).playerCtl!.draft!
    expect(offer).not.toContain('tether')
    expect(offer).toHaveLength(3)
    const shown = crew[1].session.renderView().self!.playerCtl!.draft!
    expect([shown.offer, shown.cursor]).toEqual([offer, 2])
    await play(30)
    expect([0, 1, 2].map((slot) => mods(slot).at(-1))).toEqual(['tether', 'tether', offer[2]])
  })

  it('and a finger on the third takes the one that lies there', async () => {
    const { crew, play, body, deal, mods } = await table()
    await play(5)
    deal(['rapid', 'choke', 'tether'], 0, 600)
    await play(20)
    const { offer } = body(2).playerCtl!.draft!
    crew[1].press({ draftPick: 2 })
    await play(1)
    crew[1].press({})
    await play(12)
    expect(mods(2)).toEqual([offer[2]])
  })
})
