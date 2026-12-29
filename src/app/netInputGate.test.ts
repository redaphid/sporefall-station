import { describe, expect, it } from 'vitest'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import { frameMessage } from '../net/framing/chunkedStream'
import { encodeJson } from '../net/framing/codec'
import { cardsMark, decodeInputBundle, edgeBits, encodeInputBundle, NO_CARDS, type InputRecord } from '../net/protocol/messages'
import { MsgType, PROTOCOL_VERSION, type PeerId, type Transport, type TransportEvent } from '../net/types'
import { EDGE_WINDOW, foldInputRecord, newInputState, takeTickInput, type InputState } from './inputGate'
import { NetHostSession } from './netHost'

/**
 * The host's input gate, driven through a real NetHostSession on an authored
 * room. Records reach it the two ways a WebRTC guest sends them: datagrams on
 * the unordered lane and framed packets on the reliable one, in any order.
 */

const PEER: PeerId = 'guest'

const rig = () => {
  let emit: (e: TransportEvent) => void = () => {}
  const transport: Transport = {
    role: 'host',
    medium: 'online',
    maxPacket: 65536,
    start: async () => {},
    stop: async () => {},
    sendPacket: async () => {},
    on: (h) => {
      emit = h
      return () => {}
    },
    peers: () => [PEER],
  }
  const host = new NetHostSession(
    5,
    'Host',
    { sample: () => emptyInput() },
    transport,
    'casual',
    () => 0,
    (seed, mode) => worldFromRows(walledRoom(14, 10), { seed, mode, hostile: false }),
  )
  const reliable = (msg: Uint8Array): void => {
    for (const bytes of frameMessage(msg, transport.maxPacket)) emit({ type: 'data', peer: PEER, bytes })
  }
  const datagram = (msg: Uint8Array): void => emit({ type: 'data', peer: PEER, bytes: msg, datagram: true })
  emit({ type: 'peerConnected', peer: PEER })
  reliable(encodeJson(MsgType.Hello, { v: PROTOCOL_VERSION, name: 'Guest' }))
  host.beginGame()
  const ran: InputCmd[] = []
  host.onTickInputs = (inputs) => ran.push({ ...inputs.get(1)! })
  const avatar = () => host.world.entities.find((e) => e.playerCtl?.playerId === 1)!
  return { host, reliable, datagram, ran, avatar }
}

const rec = (seq: number, cmd: Partial<InputCmd> = {}, edges: Parameters<typeof edgeBits>[0] | null = null): InputRecord => ({
  cmd: { ...emptyInput(), seq, ...cmd },
  edges: edges ? edgeBits(edges) : 0,
})
const ROLL = { attack: false, interact: false, special: false, roll: true }

describe('input gate: continuous state and edges are gated apart', () => {
  it('fires a reliable roll that arrives after a later unreliable input (#155)', () => {
    const { host, reliable, datagram, ran, avatar } = rig()
    datagram(encodeInputBundle([rec(12, { moveX: 1 })]))
    reliable(encodeInputBundle([rec(10, { moveX: 1 }, ROLL)]))
    host.tick()
    expect(ran[0].roll).toBe(true)
    expect(avatar().playerCtl!.roll).toBeDefined()
    // The late record is older movement: the held state stays seq 12's.
    expect(host.peersBySlot.get(1)!.lastInputSeq).toBe(12)
    expect(ran[0].moveX).toBe(1)
    host.tick()
    expect(ran[1].roll).toBe(false)
  })

  it('fires each record once, whichever lane and however many copies deliver it', () => {
    const { host, reliable, datagram, ran } = rig()
    const roll = rec(20, {}, ROLL)
    datagram(encodeInputBundle([rec(18), roll]))
    reliable(encodeInputBundle([roll]))
    datagram(encodeInputBundle([rec(18), roll, rec(22)]))
    datagram(encodeInputBundle([roll, rec(22), rec(24)]))
    for (let i = 0; i < 4; i++) host.tick()
    expect(ran.filter((c) => c.roll)).toHaveLength(1)
  })

  it('runs every tapped record of a bundle, one per tick, oldest first', () => {
    const { host, datagram, ran } = rig()
    datagram(
      encodeInputBundle([
        rec(2, { hotbar: 1 }),
        rec(4, {}, { attack: false, interact: false, special: false, throwItem: true }),
        rec(6, { modSwap: 0x0102 }),
        rec(8, { draftPick: 2 }),
      ]),
    )
    for (let i = 0; i < 5; i++) host.tick()
    expect(ran.map((c) => [c.hotbar, c.throwItem, c.modSwap, c.draftPick])).toEqual([
      [1, false, undefined, undefined],
      [-1, true, undefined, undefined],
      [-1, false, 0x0102, undefined],
      [-1, false, undefined, 2],
      [-1, false, undefined, undefined],
    ])
  })

  it('a tap that lands late still runs in seq order', () => {
    const { host, reliable, datagram, ran } = rig()
    const THROW = { attack: false, interact: false, special: false, throwItem: true }
    datagram(encodeInputBundle([rec(12, { hotbar: 2 })]))
    reliable(encodeInputBundle([rec(10, {}, THROW)]))
    host.tick()
    host.tick()
    expect(ran.map((c) => [c.throwItem, c.hotbar])).toEqual([
      [true, -1],
      [false, 2],
    ])
  })

  it('merges attack taps into one tick, as a held trigger would', () => {
    const { host, datagram, ran } = rig()
    const ATTACK = { attack: true, interact: false, special: false }
    datagram(encodeInputBundle([rec(2, {}, ATTACK), rec(4, {}, ATTACK)]))
    host.tick()
    host.tick()
    expect(ran.map((c) => c.attack)).toEqual([true, false])
  })

  it('drops the edges of a record older than the window', () => {
    const { host, reliable, datagram, ran } = rig()
    datagram(encodeInputBundle([rec(1000)]))
    reliable(encodeInputBundle([rec(1000 - EDGE_WINDOW, {}, ROLL)]))
    reliable(encodeInputBundle([rec(1000 - EDGE_WINDOW + 1, {}, { attack: true, interact: false, special: false })]))
    host.tick()
    expect(ran[0].roll).toBe(false)
    expect(ran[0].attack).toBe(true)
  })

  it('fires a seq again once the u16 counter comes round to it', () => {
    const { host, datagram, ran } = rig()
    datagram(encodeInputBundle([rec(100, {}, ROLL)]))
    host.tick()
    for (let seq = 300; seq <= 65_536 + 100 - 2; seq += 200) datagram(encodeInputBundle([rec(seq & 0xffff)]))
    datagram(encodeInputBundle([rec(100, {}, ROLL)]))
    host.tick()
    expect(ran.map((c) => c.roll)).toEqual([true, true])
  })

  it('accepts any first seq, then follows the counter across the wrap', () => {
    const { host, datagram } = rig()
    const p = host.peersBySlot.get(1)!
    for (const [seq, ack] of [
      [65000, 65000],
      [65535, 65535],
      [10, 10],
      [5, 10],
    ]) {
      datagram(encodeInputBundle([rec(seq)]))
      expect(p.lastInputSeq).toBe(ack)
    }
  })
})

describe('input gate: presses are for the cards they were made at', () => {
  const FIRE = { attack: true, interact: false, special: false }
  const USE = { attack: false, interact: true, special: false }
  const seen = (r: InputRecord, cards: number): InputRecord => ({ ...r, cards })
  const THESE = 9
  const OTHERS = 10
  const gate = (...records: InputRecord[]): InputState => {
    const s = newInputState()
    for (const r of records) foldInputRecord(s, r)
    return s
  }
  const press = (cmd: InputCmd) => [cmd.attack, cmd.interact, cmd.moveX, cmd.draftPick]

  it.each([
    ['no cards', NO_CARDS],
    ['the hand before', OTHERS],
  ])('whoever looks at %s takes none, however they press, and pushes no mark along', (_, cards) => {
    const s = gate(seen(rec(1, { attack: true, moveX: 1 }, FIRE), cards), seen(rec(2, { moveX: 1 }, USE), cards), seen(rec(3, { moveX: 1, draftPick: 2 }), cards))
    expect(press(takeTickInput(s, THESE))).toEqual([false, false, 0, undefined])
  })

  it('and that press is gone: it does not come back once they see the cards', () => {
    const s = gate(seen(rec(1, { attack: true }, FIRE), NO_CARDS))
    takeTickInput(s, THESE)
    foldInputRecord(s, seen(rec(2), THESE))
    expect(press(takeTickInput(s, THESE))).toEqual([false, false, 0, undefined])
  })

  it('a burst after a silence: the shots in it are not a choice, the choice in it is one', () => {
    const shots = [1, 2, 3, 4].map((n) => seen(rec(n, { attack: n % 2 === 0 }, FIRE), NO_CARDS))
    expect(press(takeTickInput(gate(...shots, seen(rec(5), THESE)), THESE))).toEqual([false, false, 0, undefined])
    expect(press(takeTickInput(gate(...shots, seen(rec(5), THESE), seen(rec(6, {}, FIRE), THESE)), THESE))).toEqual([true, false, 0, undefined])
  })

  it('a shot that comes in after the cards were seen is still a shot', () => {
    const late = gate(seen(rec(8), THESE), seen(rec(6, {}, FIRE), NO_CARDS), seen(rec(7, { draftPick: 1 }), OTHERS))
    expect(press(takeTickInput(late, THESE))).toEqual([false, false, 0, undefined])
  })

  it('with no cards here, what they look at changes nothing: they shoot, walk and open doors', () => {
    for (const cards of [undefined, NO_CARDS, OTHERS]) {
      const s = gate({ ...rec(1, { attack: true, moveX: 1 }, USE), cards })
      expect(press(takeTickInput(s))).toEqual([true, true, 1, undefined])
    }
  })

  it('an older phone says nothing, and is taken at its word as ever', () => {
    const s = gate(rec(1, { attack: true, moveX: 1, draftPick: 2 }, USE))
    expect(press(takeTickInput(s, THESE))).toEqual([true, true, 1, 2])
  })

  it('rolls, throws and the rest of the bag have nothing to do with it', () => {
    const s = gate(seen(rec(1, { hotbar: 2, throwItem: true, modSwap: 3 }, { ...FIRE, roll: true, throwItem: true, attack: false }), NO_CARDS))
    expect(takeTickInput(s, THESE)).toMatchObject({ hotbar: 2, roll: true, throwItem: true, modSwap: 3 })
  })
})

describe('the mark of a hand of cards on the wire', () => {
  const sent = (r: InputRecord): InputRecord => decodeInputBundle(encodeInputBundle([r]))[0]

  it('fits beside whatever else a record carries, for every mark there is', () => {
    for (let until = 0; until < 140; until++) {
      const cards = cardsMark({ until, deals: until % 7 })
      expect(cards).toBeGreaterThan(NO_CARDS)
      expect(cards).toBeLessThan(64)
      for (const extra of [{}, { modSwap: 0xfffe }, { draftPick: 0xe3 }, { modSwap: 1, draftPick: 0 }]) {
        const back = sent({ ...rec(until, { attack: true, ...extra }), cards })
        expect(back.cards).toBe(cards)
        expect([back.cmd.modSwap, back.cmd.draftPick]).toEqual([(extra as InputCmd).modSwap, (extra as InputCmd).draftPick])
      }
    }
    expect(sent({ ...rec(1), cards: cardsMark(undefined) }).cards).toBe(NO_CARDS)
  })

  it('costs nothing, and a letter without one is byte for byte what it was', () => {
    const plain = encodeInputBundle([rec(7, { attack: true, draftPick: 1 })])
    const marked = encodeInputBundle([{ ...rec(7, { attack: true, draftPick: 1 }), cards: cardsMark({ until: 60 }) }])
    expect(marked.length).toBe(plain.length)
    expect([...plain].filter((b, i) => b !== marked[i])).toHaveLength(1)
    expect(sent(rec(7))).not.toHaveProperty('cards')
  })

  it('tells one hand from the next: a new deal always, and new stairs within twenty ticks', () => {
    for (let until = 600; until < 640; until++) {
      for (let later = 1; later < 20; later++) expect(cardsMark({ until })).not.toBe(cardsMark({ until: until + later }))
      for (let deals = 0; deals < 6; deals++)
        for (const more of [1, 2]) for (let later = 0; later <= 240; later++) expect(cardsMark({ until, deals })).not.toBe(cardsMark({ until: until + later, deals: deals + more }))
      expect(cardsMark({ until }), 'a host from before the deals says none').toBe(cardsMark({ until, deals: 0 }))
    }
  })
})
