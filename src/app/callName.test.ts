import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { encodeJson } from '../net/framing/codec'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { MsgType, PROTOCOL_VERSION } from '../net/types'
import { callName, HEARD_MOST, NAME_MOST } from './callName'
import { openLog, readLog, wayBackLine, type LogDeps } from './captainsLog'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import type { RoomCode } from './roomCode'

// There is always one who signs the visitors' book across both pages, and one who
// leaves the line empty. The ferry goes at ten for everybody.

describe('what somebody is called', () => {
  it.each([
    ['Bram', 'Bram'],
    ['  Odile   of the  Reeds ', 'Odile of the Reeds'],
    ['Ines\nTam', 'Ines Tam'],
    ['Žofie Ñandú 水母', 'Žofie Ñandú 水母'],
    ['Gale\u202egnol', 'Gale gnol'],
    ['<b>Tam</b>', '<b>Tam</b>'],
  ])('%j: %j', (said, called) => expect(callName(said, 1)).toBe(called))

  it.each([undefined, null, 7, {}, ['Bram'], '', '   ', '\u0000\u0007', '\ud800', '\u200b\u200d'])('%j is no name: the number on their back', (said) =>
    expect(callName(said, 2)).toBe('Player 3'))

  it('however long, it fits the line, and no letter is cut in two', () => {
    expect(callName('x'.repeat(1e6), 1)).toBe('x'.repeat(NAME_MOST))
    const fish = callName('🐟'.repeat(500), 1)
    expect([...fish]).toEqual(Array(NAME_MOST).fill('🐟'))
    expect(callName(`${'x'.repeat(NAME_MOST - 1)} y`, 1)).toBe('x'.repeat(NAME_MOST - 1))
  })

  it('thirty letters are cut at twenty-four, and nobody is sent away for it', () => {
    expect(callName('Bartholomew of the Hollow Reeds', 1)).toBe('Bartholomew of the Hollo')
  })

  it.each([
    ['a fish', '🐟'],
    ['a flag', '🇳🇴'],
    ['a diver', '👩🏽‍🚀'],
    ['a family', '👨‍👩‍👧‍👦'],
    ['an accent that comes by itself', 'e\u0301'],
  ])('%s is one letter: all of it or none', (_, one) => {
    expect(callName('x'.repeat(NAME_MOST - 1) + one + one, 1)).toBe('x'.repeat(NAME_MOST - 1) + one)
    expect(callName('x'.repeat(NAME_MOST) + one, 1)).toBe('x'.repeat(NAME_MOST))
    // More of them than anybody listens to: what was heard of the last one is not said.
    for (const lead of ['', 'x', 'xx', 'xxx', 'xxxx', 'xxxxx', 'xxxxxx']) {
      const said = callName(lead + one.repeat(HEARD_MOST), 1)
      expect(said).toBe(lead + one.repeat((said.length - lead.length) / one.length))
      expect(callName((lead + one.repeat(HEARD_MOST)).slice(0, HEARD_MOST), 1)).toBe(said) // cut on their own phone first
    }
  })
})

describe('and what their name does to the others', () => {
  const still = { sample: () => emptyInput() }
  const open: (() => void)[] = []
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    for (const end of open.splice(0)) end()
    vi.useRealTimers()
  })

  const lobby = async (captain = 'Odile') => {
    const hub = new Hub(20)
    const dial = (role: 'host' | 'client') => {
      const line = new WsTransport(role, 'FERRY', 'ws://relay/ws', hub.connect)
      open.push(() => void line.stop())
      return line
    }
    const quiet = (seed: number, mode: 'casual' | 'normal') => worldFromRows(walledRoom(40, 12), { seed, mode, hostile: false })
    const host = new NetHostSession(3, captain, still, dial('host'), 'casual', undefined, quiet)
    await host.start()
    const crew: NetClientSession[] = []
    const sail = async (ms: number) => {
      for (let t = 0; t < ms; t += 1000 / 30) {
        host.tick()
        for (const f of crew) f.tick()
        await vi.advanceTimersByTimeAsync(1000 / 30)
      }
    }
    /** `hello`: what their game really says, if it is not one of ours. */
    const join = async (name: string, hello?: object) => {
      const line = dial('client')
      const sendPacket = line.sendPacket.bind(line)
      line.sendPacket = (peer, bytes) => {
        if (!hello || bytes[2] !== MsgType.Hello) return sendPacket(peer, bytes)
        const said = encodeJson(MsgType.Hello, { v: PROTOCOL_VERSION, ...hello })
        return sendPacket(peer, Uint8Array.from([said.length & 255, said.length >> 8, ...said]))
      }
      const f = new NetClientSession(name, still, line)
      const lists: string[][] = []
      f.onLobbyChange = ({ players }) => lists.push(players.map((p) => p.name))
      crew.push(f)
      await f.start()
      await sail(1_000)
      return Object.assign(f, { lists })
    }
    return { host, join, sail }
  }
  const long = 'x'.repeat(NAME_MOST)

  it.each([5_000, 16_300, 100_000])('%i letters: they are in, and so is everybody else', async (letters) => {
    const { host, join, sail } = await lobby()
    const bram = await join('Bram')
    const cleo = await join('x'.repeat(letters))
    expect(bram.lists.at(-1)).toEqual(['Odile', 'Bram', long])
    host.beginGame()
    await sail(3_000)
    for (const f of [bram, cleo]) {
      expect(f.phase).toBe('playing')
      expect(f.renderView().level.w).toBeGreaterThan(1)
      expect(f.renderView().entities.filter((e) => e.playerCtl)).toHaveLength(3)
    }
  })

  it('a game of their own making, that says all of it: the same', async () => {
    const { host, join, sail } = await lobby()
    const bram = await join('Bram')
    await join('', { name: 'x'.repeat(16_000) })
    host.beginGame()
    await sail(1_000)
    expect(bram.lists.at(-1)).toEqual(['Odile', 'Bram', long])
    expect(bram.phase).toBe('playing')
  })

  it('the captain is no better', async () => {
    const { host, join, sail } = await lobby('x'.repeat(20_000))
    const bram = await join('Bram')
    expect(bram.lists.at(-1)).toEqual([long, 'Bram'])
    host.beginGame()
    await sail(1_000)
    expect(bram.phase).toBe('playing')
  })

  it.each([{}, { name: null }, { name: 7 }, { name: { toString: 1 } }, { name: '' }])('%j: they are let in, by number, and the captain still finds the way back', async (hello) => {
    const { host, join, sail } = await lobby()
    await join('Bram')
    const quiet = await join('', hello)
    expect(quiet.lists.at(-1)).toEqual(['Odile', 'Bram', 'Player 3'])
    host.beginGame()
    await sail(1_000)
    const kept = new Map<string, string>()
    const deps: LogDeps = {
      store: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
      locks: { request: async (_: string, __: LockOptions, f: (l: Lock | null) => unknown) => f({ name: _, mode: 'exclusive' }) } as unknown as LogDeps['locks'],
    }
    expect((await openLog(deps))!.write({ room: 'DAKY' as RoomCode, caller: '0'.repeat(32), run: host.onPaper()! })).toBe(true)
    expect(wayBackLine((await readLog(deps))!)).toBe('Room DAKY, floor 1, with Bram and Player 3')
  })
})
