// @vitest-environment happy-dom
//
// "It's four letters, Bram." "One of them's a number." The code goes by itself now. The
// real page, on a relay in the drawer: the link is sent, tapped, tapped twice, chewed by
// somebody's messenger, and tapped by Odile herself, who only wanted to see what it does.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import { RtcTransport } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { answered, clearBench, click, draw, menu, page, playing, press, until, wait } from './bootTestkit'
import { invitationTo, isOwnDoor, keepDoor, readInvitation, withoutInvitation } from './invitation'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import { NO_HOST_MS } from './onlineSession'
import type { RoomCode } from './roomCode'

vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())

const CODE = 'K7QX' as RoomCode
const SITE = 'https://sporefall.example/betas/soup/'

describe('the link', () => {
  it('goes to this build and names the room, and nothing else', () => {
    expect(invitationTo(CODE, SITE)).toBe('https://sporefall.example/betas/soup/?join=K7QX')
    expect(invitationTo(CODE, 'https://sporefall.example/')).toBe('https://sporefall.example/?join=K7QX')
  })

  it.each([
    ['', undefined],
    ['?seed=7', undefined],
    ['?join=K7QX', 'K7QX'],
    ['?join=k7qx', 'K7QX'], // a phone that writes everything small
    ['?join=K7-QX', 'K7QX'],
    ['?join=K7QX%20', 'K7QX'],
    ['?join=K7QX&utm_source=chat', 'K7QX'],
    ['?join=', 'broken'],
    ['?join', 'broken'],
    ['?join=K7Q', 'broken'],
    ['?join=K7QXX', 'broken'],
    ['?join=K7QX.', 'broken'], // the full stop of the sentence it stood in
    ['?join=K0QX', 'broken'],
    ['?join=%3Cimg%20src%3Dx%3E', 'broken'],
    [`?join=${'K7QX'.repeat(5000)}`, 'broken'],
  ])('%s', (search, means) => {
    expect(readInvitation(new URLSearchParams(search))).toBe(means)
  })

  it('is forgotten without a trace, and the rest of the address stays', () => {
    expect(withoutInvitation(`${SITE}?join=K7QX`)).toBe(SITE)
    expect(withoutInvitation(`${SITE}?name=Bram&join=K7QX&e2e=1#x`)).toBe(`${SITE}?name=Bram&e2e=1#x`)
  })
})

/** The locks of one phone, for all its tabs. */
const phone = () => {
  const held = new Set<string>()
  const request = async (name: string, _: LockOptions, act: (lock: object | null) => unknown): Promise<unknown> => {
    if (held.has(name)) return act(null)
    held.add(name)
    try {
      return await act({ name })
    } finally {
      held.delete(name)
    }
  }
  return { held, request, query: () => Promise.resolve({ held: [...held].map((name) => ({ name, mode: 'exclusive' as const, clientId: '' })), pending: [] }) }
}
type Locks = Pick<LockManager, 'request' | 'query'>

describe('one’s own door', () => {
  it('is known on the same phone while the page that hosts is there, and that room only', async () => {
    const locks = phone() as unknown as Locks
    expect(await isOwnDoor(locks, 'online-K7QX')).toBe(false)
    const letGo = keepDoor(locks, 'online-K7QX')
    expect(await isOwnDoor(locks, 'online-K7QX')).toBe(true)
    expect(await isOwnDoor(locks, 'online-K7CU')).toBe(false)
    letGo()
    await wait(1)
    expect(await isOwnDoor(locks, 'online-K7QX')).toBe(false)
  })

  it('a browser without locks, or with angry ones, opens all doors', async () => {
    expect(() => keepDoor(undefined, 'online-K7QX')()).not.toThrow()
    keepDoor({ request: () => Promise.reject(new Error('SecurityError')) } as unknown as Locks, 'online-K7QX')
    expect(await isOwnDoor(undefined, 'online-K7QX')).toBe(false)
    expect(await isOwnDoor({ query: () => Promise.reject(new Error('SecurityError')) }, 'online-K7QX')).toBe(false)
  })
})

describe('on the page', () => {
  let hub: Hub
  let locks: ReturnType<typeof phone>
  beforeEach(() => {
    hub = new Hub()
    localStorage.clear()
    sessionStorage.clear()
    locks = phone()
    Object.defineProperty(navigator, 'locks', { configurable: true, value: locks })
  })
  afterEach(() => {
    clearBench() // or the last page goes on ringing
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    for (const key of ['locks', 'share', 'clipboard']) Reflect.deleteProperty(navigator, key)
  })

  const nobody = { sample: () => emptyInput() }
  const line = (role: 'host' | 'client', code: string = CODE): RtcTransport => new RtcTransport(new WsTransport(role, `online-${code}`, 'ws://relay/ws', hub.connect))
  const odile = async (code: string = CODE): Promise<NetHostSession> => {
    const host = new NetHostSession(7, 'Odile', nobody, line('host', code))
    await host.start()
    return host
  }
  const open = async (path: string): Promise<void> => {
    vi.resetModules()
    page(path)
    const { connect } = hub
    vi.stubGlobal('WebSocket', function (url: string) {
      return connect(url)
    })
    await import('../main')
  }
  const role = (name: string): HTMLElement | null => document.querySelector(`[data-role="${name}"]`)
  const labels = (): string[] => [...role('invited')!.querySelectorAll('button')].map((b) => b.textContent!)
  const byLink = async (path = `/?join=${CODE}`): Promise<void> => {
    await open(path)
    await until(() => role('invited'))
  }
  /** Sockets of this page, and not of whoever plays the others. */
  const knocks = (before: number): number => hub.dials.length - before

  it('it asks, and until somebody says yes nothing knocks', async () => {
    const host = await odile()
    const before = hub.dials.length
    await byLink()
    expect(labels()).toEqual(['Join K7QX', 'Back to menu'])
    expect(role('start-menu')).toBeNull()
    await wait(60)
    expect(knocks(before)).toBe(0)
    expect(host.lobbyPlayers()).toHaveLength(1)
    expect(location.search).toBe('?join=K7QX') // asleep, and loaded again: it asks again
    click('Join K7QX')
    await until(() => host.lobbyPlayers().length === 2)
    expect(location.search).toBe('')
    expect(role('invited')).toBeNull()
  })

  it('into a run that is under way as well', async () => {
    const host = await odile()
    host.beginGame()
    for (let i = 0; i < 40; i++) host.tick()
    await byLink()
    click('Join K7QX')
    for (let i = 0; i < 400 && !role('pause-button'); i++) {
      host.tick()
      draw()
      await wait(2)
    }
    expect(role('pause-button')).not.toBeNull()
    expect(host.world.entities.filter((e) => e.playerCtl)).toHaveLength(2)
  })

  it('no is no: the menu, a clean address, and nobody has knocked', async () => {
    await odile()
    const before = hub.dials.length
    await byLink(`/?join=${CODE}&name=Bram`)
    click('Back to menu')
    await until(() => role('start-menu'))
    expect(location.search).toBe('?name=Bram')
    expect(knocks(before)).toBe(0)
  })

  it('a link somebody chewed on is the menu, with a word about it', async () => {
    await open('/?join=K7Q%E2%80%A6')
    await menu()
    expect(document.body.textContent).toContain('That link is broken. Here is the game')
    expect(location.search).toBe('')
    expect(hub.dials).toHaveLength(0)
  })

  it('whoever has a run of their own finds it as it was', async () => {
    await open('/?draft=off')
    await menu()
    click('Solo run')
    await playing()
    draw(120)
    window.dispatchEvent(new Event('pagehide'))
    const kept = JSON.stringify({ ...localStorage })
    expect(kept).toContain('world')
    const host = await odile()
    await byLink()
    click('Join K7QX')
    await until(() => host.lobbyPlayers().length === 2)
    window.dispatchEvent(new Event('pagehide'))
    const { ...now } = localStorage
    for (const [key, was] of Object.entries(JSON.parse(kept) as Record<string, string>)) if (was.includes('"world"')) expect(now[key]).toBe(was)
  })

  it('nobody there just now: it says to stay, and lets them in when she is back', async () => {
    const set = globalThis.setTimeout
    vi.stubGlobal('setTimeout', (f: () => void, ms?: number) => set(f, ms === NO_HOST_MS ? 50 : ms))
    await byLink()
    click('Join K7QX')
    await until(() => role('lobby')?.textContent?.includes('Stay, and you are in as soon as your friend is back'))
    vi.stubGlobal('setTimeout', set)
    const host = await odile()
    await until(() => host.lobbyPlayers().length === 2, 20_000)
    await until(() => role('lobby')?.textContent?.includes('waiting for host to start'))
  }, 30_000)

  it('nobody there, and the page is loaded again: it goes on waiting, and says the same', async () => {
    const set = globalThis.setTimeout
    vi.stubGlobal('setTimeout', (f: () => void, ms?: number) => set(f, ms === NO_HOST_MS ? 50 : ms))
    const waits = (): Promise<void> => until(() => role('lobby')?.textContent?.includes('Stay, and you are in as soon as your friend is back'))
    await byLink()
    click('Join K7QX')
    await waits()
    window.dispatchEvent(new Event('pagehide'))
    locks.held.clear() // they go with their page
    await open('/')
    await waits()
    expect(role('invited')).toBeNull()
    vi.stubGlobal('setTimeout', set)
    const host = await odile()
    await until(() => host.lobbyPlayers().length === 2, 20_000)
  }, 30_000)

  it('"which one am I?" The list says it, on every glass in the room', async () => {
    const list = (): string[] => [...document.querySelectorAll('#players > *')].map((r) => (r.getAttribute('aria-current') === 'true' ? `[${r.textContent}]` : r.textContent))
    const host = await odile()
    const tuck = new NetClientSession('Tuck', nobody, line('client'))
    await tuck.start()
    await until(() => host.lobbyPlayers().length === 2)
    await byLink()
    click('Join K7QX')
    await until(() => list().length === 3)
    expect(list()).toEqual(['P1 · Odile', 'P2 · Tuck', '[P3 · your name?]'])
    expect(host.lobbyPlayers().at(-1)).toEqual({ slot: 2, name: 'Player 3' }) // what an older glass reads
    await tuck.close()
    await until(() => list().length === 2)
    expect(list()).toEqual(['P1 · Odile', '[P3 · your name?]'])
  })

  describe('"And you are?"', () => {
    const field = (): HTMLInputElement => role('your-name')!.querySelector('input')!
    const sayIt = (name: string): void => {
      press('say-name')
      field().value = name
      field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    }
    const mine = (): string => document.querySelector('#players [aria-current]')!.textContent!

    it('he says it, everybody reads it, and the phone knows it in the next room', async () => {
      const host = await odile()
      await byLink()
      click('Join K7QX')
      await until(() => role('say-name'))
      sayIt('Bram')
      expect(role('your-name')).toBeNull()
      await until(() => host.lobbyPlayers()[1]?.name === 'Bram')
      await until(() => mine() === 'P2 · Bram')

      window.dispatchEvent(new Event('pagehide'))
      clearBench()
      sessionStorage.clear() // another evening, another room
      locks.held.clear()
      hub = new Hub()
      const cleo = await odile('AF98')
      const tuck = new NetClientSession('Tuck', nobody, line('client', 'AF98'))
      await tuck.start()
      await until(() => cleo.lobbyPlayers().length === 2)
      await byLink('/?join=AF98')
      click('Join AF98')
      await until(() => cleo.lobbyPlayers().length === 3)
      expect(cleo.lobbyPlayers().at(-1)).toEqual({ slot: 2, name: 'Bram' })
      await until(() => role('say-name'))
      sayIt('') // no letters are an answer as well
      await until(() => mine() === 'P3 · your name?')
      expect(cleo.lobbyPlayers().at(-1)!.name).toBe('Player 3')
      expect({ ...localStorage }).not.toHaveProperty('sporefall.name')
    })

    it('she starts while he is at the third letter: he is in the run, and the field is gone', async () => {
      const host = await odile()
      await byLink()
      click('Join K7QX')
      await until(() => role('say-name'))
      press('say-name')
      field().value = 'Bra'
      host.beginGame()
      const beat = setInterval(() => host.tick(), 33)
      await playing()
      clearInterval(beat)
      expect(role('your-name')).toBeNull()
      expect({ ...localStorage }).not.toHaveProperty('sporefall.name')
    })
  })

  it('a full house says so', async () => {
    const host = await odile()
    const crew = await Promise.all(
      Array.from({ length: 7 }, async (_, i) => {
        const friend = new NetClientSession(`Friend ${i}`, nobody, line('client'))
        await friend.start()
        return friend
      }),
    )
    await until(() => host.lobbyPlayers().length === 8)
    await byLink()
    click('Join K7QX')
    await until(() => /full/i.test(role('lobby')?.textContent ?? ''))
    expect(host.lobbyPlayers()).toHaveLength(8)
    expect(crew).toHaveLength(7)
  })

  describe('whoever hosts', () => {
    const hosting = async (): Promise<string> => {
      await open('/')
      await menu()
      click('Play online')
      await answered()
      await until(() => role('online-host'))
      press('online-host')
      await until(() => document.querySelector('#room-code')?.textContent)
      return document.querySelector('#room-code')!.textContent!
    }
    const send = (): HTMLElement => role('send-code')!

    it('is the first on the list, and sees whoever comes', async () => {
      const code = await hosting()
      const rows = (): string[] => [...document.querySelectorAll('#players > *')].map((r) => `${r.textContent}${r.getAttribute('aria-current') === 'true' ? ' <' : ''}`)
      expect(rows()).toEqual(['P1 · your name? <'])
      const friend = new NetClientSession('', nobody, line('client', code as RoomCode))
      await friend.start()
      await until(() => rows().length === 2)
      expect(rows()).toEqual(['P1 · your name? <', 'P2'])
      await friend.close()
    })

    it('says her name too, and it stands before whoever comes', async () => {
      const code = await hosting()
      press('say-name')
      const input = role('your-name')!.querySelector('input')!
      expect(document.activeElement).toBe(input)
      input.value = ' Odile '
      ;[...role('your-name')!.querySelectorAll('button')].find((b) => b.textContent === 'Done')!.click()
      expect(document.querySelector('#players')!.textContent).toBe('P1 · Odile')
      expect(localStorage.getItem('sporefall.name')).toBe('Odile')
      const friend = new NetClientSession('', nobody, line('client', code as RoomCode))
      const lists: string[][] = []
      friend.onLobbyChange = ({ players }) => lists.push(players.map((p) => p.name))
      await friend.start()
      await until(() => lists.length)
      expect(lists.at(-1)).toEqual(['Odile', 'Player 2'])
      await friend.close()
    })

    it('sends the code that is on the glass', async () => {
      const share = vi.fn(() => Promise.resolve())
      Object.defineProperty(navigator, 'share', { configurable: true, value: share })
      const code = await hosting()
      expect(send().textContent).toBe('Send it')
      send().click()
      await until(() => send().textContent === 'Sent')
      expect(share).toHaveBeenCalledTimes(1)
      const [{ url, text }] = share.mock.calls[0] as unknown as [{ url: string; text: string }]
      expect(readInvitation(new URL(url).searchParams)).toBe(code)
      expect(text).toContain(code)
      expect(url + text).not.toMatch(/Player|name=/) // nobody's name goes along
    })

    it('says when it was copied instead, and nothing if they thought better of it', async () => {
      const writeText = vi.fn(() => Promise.resolve())
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
      const code = await hosting()
      send().click()
      await until(() => send().textContent === 'Link copied')
      expect((writeText.mock.calls[0] as unknown as [string])[0]).toContain(`?join=${code}`)
      Object.defineProperty(navigator, 'share', { configurable: true, value: () => Promise.reject(Object.assign(new Error(), { name: 'AbortError' })) })
      send().click()
      await until(() => send().textContent === 'Send it')
      expect(writeText).toHaveBeenCalledTimes(1)
    })

    it.each(['Odile, whose room it is', 'Bram, who came by the code'])('sends it out of the run as well: %s', async (who) => {
      const share = vi.fn<(what: ShareData) => Promise<void>>(() => Promise.resolve())
      Object.defineProperty(navigator, 'share', { configurable: true, value: share })
      let code: string = CODE
      const hers = who.startsWith('Odile')
      const host = hers ? undefined : await odile()
      if (hers) {
        code = await hosting()
        click('Start game')
      } else {
        await byLink()
        click('Join K7QX')
        await until(() => host!.lobbyPlayers().length === 2)
        host!.beginGame()
      }
      for (let i = 0; i < 400 && !role('pause-button'); i++) {
        host?.tick()
        draw()
        await wait(2)
      }
      await playing()
      role('pause-button')!.click()
      draw(3)
      expect(role('pause-menu')!.style.display).toBe('flex')
      expect(role('pause-room')!.textContent).toBe(`Room${code}Send it`)
      role('pause-room')!.querySelector('button')!.click()
      expect(share).toHaveBeenCalledTimes(1)
      expect(readInvitation(new URL(share.mock.calls[0][0].url!).searchParams)).toBe(code)
    })

    it('and taps it herself: it is her own room, open in the other tab', async () => {
      const code = await hosting()
      const before = hub.dials.length
      await byLink(`/?join=${code}`)
      expect(role('invited')!.textContent).toContain(`${code} is your own room`)
      expect(labels()).toEqual(['Back to menu'])
      expect(knocks(before)).toBe(0)
    })

    it('and that tab is gone: it is her way back, as the host', async () => {
      const code = await hosting()
      click('Start game')
      await playing()
      draw(60)
      window.dispatchEvent(new Event('pagehide'))
      sessionStorage.clear() // another tab
      locks.held.clear()
      await byLink(`/?join=${code}`)
      expect(labels()).toEqual([`Back to ${code}`, 'Back to menu'])
      click(`Back to ${code}`)
      await playing()
      expect(document.body.textContent).not.toContain('Waiting for the host')
      expect('world' in window).toBe(true)
    })

    it('has no such button before there is a code, nor has a friend', async () => {
      const host = await odile()
      await byLink()
      click('Join K7QX')
      await until(() => host.lobbyPlayers().length === 2)
      expect(role('send-code')).toBeNull()
    })
  })

  it('"Join co-op" where Bluetooth cannot: on with a code, in one tap', async () => {
    await open('/')
    await menu()
    click('Join co-op')
    await answered()
    await until(() => role('join-unsupported'))
    click('Join with a code')
    await until(() => role('online-code'))
    expect(role('join-unsupported')).toBeNull()
  })
})
