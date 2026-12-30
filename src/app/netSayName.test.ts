// "And you are?" The night clerk at the airlock keeps a pencil behind her ear. Until the
// doors open anybody may have their line in the book written anew. After that the book is
// shut, and what stands in it goes down with you.
//
// Real sessions over the relay's own planner. The radio that loses a word is a line that
// is told to drop it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { decodeJson, encodeJson } from '../net/framing/codec'
import type { HelloMsg } from '../net/protocol/messages'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { MsgType, PROTOCOL_VERSION } from '../net/types'
import { NAME_MOST } from './callName'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

const still = { sample: () => emptyInput() }
const open: (() => void)[] = []
beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  for (const end of open.splice(0)) end()
  vi.useRealTimers()
})

/** A message as it goes over the line: its length, then itself. */
const framed = (msg: Uint8Array): Uint8Array => Uint8Array.from([msg.length & 255, msg.length >> 8, ...msg])

const airlock = async () => {
  const hub = new Hub()
  const quiet = (seed: number, mode: 'casual' | 'normal') => worldFromRows(walledRoom(40, 12), { seed, mode, hostile: false })
  const line = new WsTransport('host', 'BOOK', 'ws://relay/ws', hub.connect)
  open.push(() => void line.stop())
  const host = new NetHostSession(3, 'Odile', still, line, 'casual', undefined, quiet)
  const wrote: string[][] = []
  host.onLobbyChange = (players) => wrote.push(players.map((p) => p.name))
  await host.start()
  const crew: NetClientSession[] = []
  const pass = async (ms: number): Promise<void> => {
    for (let t = 0; t < ms; t += 1000 / 30) {
      host.tick()
      for (const f of crew) f.tick()
      await vi.advanceTimersByTimeAsync(1000 / 30)
    }
  }
  /** `loses`: which of their Hellos the line swallows. */
  const guest = async (name: string, { loses = () => false, ticket }: { loses?: (nth: number) => boolean; ticket?: { slot: number; token: string } } = {}) => {
    const line = new WsTransport('client', 'BOOK', 'ws://relay/ws', hub.connect)
    open.push(() => void line.stop())
    const hellos: HelloMsg[] = []
    const sendPacket = line.sendPacket.bind(line)
    line.sendPacket = (peer, bytes) => {
      if (bytes[2] !== MsgType.Hello) return sendPacket(peer, bytes)
      hellos.push(decodeJson<HelloMsg>(bytes.slice(2)))
      return loses(hellos.length) ? Promise.resolve() : sendPacket(peer, bytes)
    }
    const kept = { ticket }
    const f = new NetClientSession(name, still, line, undefined, { ticket, keep: (t) => void (kept.ticket = t), forget: () => void (kept.ticket = undefined) })
    const lists: string[][] = []
    f.onLobbyChange = ({ players }) => lists.push(players.map((p) => p.name))
    crew.push(f)
    await f.start()
    await pass(300)
    return Object.assign(f, { lists, hellos, kept, line, says: (hello: object) => sendPacket('host', framed(encodeJson(MsgType.Hello, { v: PROTOCOL_VERSION, ...hello }))) })
  }
  const bodies = (): number => host.world.entities.filter((e) => e.playerCtl && !e.dead).length
  return { hub, host, wrote, guest, pass, bodies, names: () => host.lobbyPlayers().map((p) => p.name) }
}

describe('a name said in the lobby', () => {
  it('stands on every list, and the seat is the same', async () => {
    const { host, guest, pass, names } = await airlock()
    const [bram, cleo] = [await guest(''), await guest('')]
    expect(names()).toEqual(['Odile', 'Player 2', 'Player 3'])
    bram.sayName('Bram')
    await pass(200)
    for (const list of [names(), bram.lists.at(-1), cleo.lists.at(-1)]) expect(list).toEqual(['Odile', 'Bram', 'Player 3'])
    expect([bram.slot, cleo.slot, bram.phase]).toEqual([1, 2, 'lobby'])
    expect(host.lobbyPlayers()).toHaveLength(3)
  })

  it('the host says theirs, and everybody reads it', async () => {
    const { host, guest, pass, wrote } = await airlock()
    const bram = await guest('Bram')
    host.sayName('Captain')
    await pass(200)
    expect(wrote.at(-1)).toEqual(['Captain', 'Bram'])
    expect(bram.lists.at(-1)).toEqual(['Captain', 'Bram'])
    host.sayName('  ')
    await pass(200)
    expect(bram.lists.at(-1)).toEqual(['Player 1', 'Bram'])
  })

  it('goes down with them into the run, and into the lobby after a blink', async () => {
    const { host, guest, pass, names, bodies } = await airlock()
    const bram = await guest('')
    bram.sayName('Bram')
    await pass(200)
    void bram.line.reconnect?.(true)
    await pass(4_000)
    expect(bram.phase).toBe('lobby')
    expect(names()).toEqual(['Odile', 'Bram'])
    host.beginGame()
    await pass(1_000)
    expect(bram.phase).toBe('playing')
    void bram.line.reconnect?.(true)
    await pass(4_000)
    expect(bram.phase).toBe('playing')
    expect(names()).toEqual(['Odile', 'Bram'])
    expect(bodies()).toBe(2)
  })

  it.each([
    ['nothing but blanks', ' \u0000\t ', 'Player 2'],
    ['a hundred thousand letters', 'x'.repeat(100_000), 'x'.repeat(NAME_MOST)],
    ['somebody else’s', 'Odile', 'Odile'],
    ['markup', '<b>Bram</b>', '<b>Bram</b>'],
    ['a name that turns the line around', 'Gale\u202egnol', 'Gale gnol'],
  ])('%s: written as at the door, and everybody goes down', async (_, said, stands) => {
    const { host, guest, pass, names } = await airlock()
    const [bram, cleo] = [await guest('Bram'), await guest('Cleo')]
    bram.sayName(said)
    await pass(200)
    expect(names()).toEqual(['Odile', stands, 'Cleo'])
    host.beginGame()
    await pass(1_000)
    expect([bram.phase, cleo.phase]).toEqual(['playing', 'playing'])
  })

  it('and after a lost run, for whoever came too late for it', async () => {
    const { host, guest, pass, names, bodies } = await airlock()
    await guest('Bram')
    host.beginGame()
    await pass(500)
    host.world.gameOver = true
    const cleo = await guest('')
    expect(cleo.phase).toBe('lobby')
    cleo.sayName('Cleo')
    await pass(200)
    expect(names()).toEqual(['Odile', 'Bram', 'Cleo'])
    host.restart()
    await pass(1_000)
    expect(cleo.phase).toBe('playing')
    expect(bodies()).toBe(3)
  })
})

describe('the book is shut', () => {
  it.each(['first the name, then Start', 'first Start, then the name'])('in the same moment, %s: one body each, and all of them in', async (order) => {
    const { host, guest, pass, bodies, names } = await airlock()
    const [bram, cleo] = [await guest(''), await guest('Cleo')]
    const acts = [() => bram.sayName('Bram'), () => host.beginGame()]
    for (const act of order.startsWith('first the name') ? acts : acts.reverse()) act()
    await pass(5_000)
    expect([bram.phase, cleo.phase]).toEqual(['playing', 'playing'])
    expect(bodies()).toBe(3)
    expect(names()).toEqual(['Odile', 'Player 2', 'Cleo']) // the doors were quicker than the pencil
  })

  it('in the run nobody gets another name, whatever they send', async () => {
    const { host, guest, pass, names, bodies, wrote } = await airlock()
    const bram = await guest('Bram')
    host.beginGame()
    await pass(500)
    const pages = wrote.length
    await bram.says({ name: 'Odile' })
    await bram.says({ name: 'Odile', rejoin: { slot: 0, token: 'x' } })
    bram.sayName('Tuck')
    await pass(1_000)
    expect(names()).toEqual(['Odile', 'Bram'])
    expect(wrote).toHaveLength(pages)
    expect(bodies()).toBe(2)
    expect(bram.phase).toBe('playing')
  })
})

describe('what it costs', () => {
  it('the same Hello again, nine times over, tells the others nothing', async () => {
    const { guest, pass, wrote } = await airlock()
    const [bram, cleo] = [await guest('Bram'), await guest('Cleo')]
    const [pages, heard] = [wrote.length, cleo.lists.length]
    for (let i = 0; i < 9; i++) await bram.says(bram.hellos[0])
    await pass(500)
    expect(wrote).toHaveLength(pages)
    expect(cleo.lists).toHaveLength(heard)
  })

  it('the host who says the same name again says nothing', async () => {
    const { host, guest, pass, wrote } = await airlock()
    const bram = await guest('Bram')
    const [pages, heard] = [wrote.length, bram.lists.length]
    host.sayName('Odile')
    host.sayName(' Odile ')
    await pass(500)
    expect([wrote.length, bram.lists.length]).toEqual([pages, heard])
  })

  it('heard at once, it is said once', async () => {
    const { guest, pass } = await airlock()
    const bram = await guest('')
    bram.sayName('Bram')
    await pass(10_000)
    expect(bram.hellos.map((h) => h.name)).toEqual(['', 'Bram'])
  })
})

describe('a line that loses words', () => {
  it('swallows the name: it is said once more', async () => {
    const { guest, pass, names } = await airlock()
    const bram = await guest('', { loses: (nth) => nth === 2 })
    bram.sayName('Bram')
    await pass(1_000)
    expect(names()).toEqual(['Odile', 'Player 2'])
    await pass(4_000)
    expect(names()).toEqual(['Odile', 'Bram'])
    expect(bram.lists.at(-1)).toEqual(['Odile', 'Bram'])
  })

  it('and again, or the host is an older one: then the list says what it says, and nobody nags', async () => {
    const { guest, pass, names } = await airlock()
    const bram = await guest('', { loses: (nth) => nth > 1 })
    bram.sayName('Bram')
    await pass(20_000)
    expect(bram.hellos).toHaveLength(3)
    expect(names()).toEqual(['Odile', 'Player 2'])
    expect(bram.lists.at(-1)).toEqual(['Odile', 'Player 2'])
    expect(bram.phase).toBe('lobby')
  })

  it('two names in a row: the last one stands, and is asked for once', async () => {
    const { guest, pass, names } = await airlock()
    const bram = await guest('')
    bram.sayName('Brm')
    await pass(1_000)
    bram.sayName('Bram')
    await pass(10_000)
    expect(names()).toEqual(['Odile', 'Bram'])
    expect(bram.hellos.map((h) => h.name)).toEqual(['', 'Brm', 'Bram'])
  })

  it('said before anybody has let them in: every knock from there on has the new one', async () => {
    const { guest, pass, names } = await airlock()
    const bram = await guest('', { loses: (nth) => nth <= 2 })
    expect(bram.phase).toBe('connecting')
    bram.sayName('Bram')
    await pass(6_000)
    expect(bram.phase).toBe('lobby')
    expect(names()).toEqual(['Odile', 'Bram'])
    expect(bram.hellos.map((h) => h.name)).toEqual(['', 'Bram', 'Bram'])
  })

  it.each([0, 300, 3000])('said while the line comes back, and the answer to the knock takes %i ms: it stands in the end', async (ms) => {
    const { hub, guest, pass, names } = await airlock()
    const bram = await guest('')
    expect(names()).toEqual(['Odile', 'Player 2'])
    Object.assign(hub.up, { ms, kbit: 100_000 })
    const before = bram.hellos.length
    hub.breakLines('client')
    for (let i = 0; i < 400 && bram.hellos.length === before; i++) await pass(30)
    expect(bram.phase).toBe('reconnecting') // the knock is out, with no name on it
    bram.sayName('Bram')
    await pass(20_000)
    expect(bram.phase).toBe('lobby')
    expect(names()).toEqual(['Odile', 'Bram'])
    expect(bram.lists.at(-1)).toEqual(['Odile', 'Bram'])
    const { length } = bram.hellos
    await pass(10_000)
    expect(bram.hellos).toHaveLength(length) // and then it is let be
  })

  it('and whoever comes back to a place of theirs still lays claim to it', async () => {
    const { host, guest, pass, bodies } = await airlock()
    const bram = await guest('Bram')
    host.beginGame()
    await pass(500)
    const ticket = bram.kept.ticket
    const body = bram.renderView().self!.id
    await bram.line.stop()
    await pass(500)
    const again = await guest('Bram', { ticket, loses: (nth) => nth === 1 })
    again.sayName('Bram the Second')
    await pass(4_000)
    expect(again.hellos.at(-1)!.rejoin).toMatchObject(ticket!)
    expect(again.phase).toBe('playing')
    expect(again.renderView().self!.id).toBe(body)
    expect(bodies()).toBe(2)
  })

  it('once in, the claim is not laid again', async () => {
    const { guest, pass, names } = await airlock()
    const bram = await guest('', { ticket: { slot: 5, token: 'from another evening' } })
    bram.sayName('Bram')
    await pass(500)
    expect(names()).toEqual(['Odile', 'Bram'])
    expect(bram.hellos.map((h) => !!h.rejoin)).toEqual([true, false])
  })

  it('and when they leave, nothing goes on asking', async () => {
    const { guest, pass, names } = await airlock()
    const bram = await guest('', { loses: (nth) => nth > 1 })
    bram.sayName('Bram')
    await bram.close()
    await pass(10_000)
    expect(bram.hellos).toHaveLength(2)
    expect(names()).toEqual(['Odile'])
  })
})
