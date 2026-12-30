// @vitest-environment happy-dom
//
// Bram has tapped the link with his thumb half beside the button. He is in the lobby now,
// and his tea is boiling over. He presses Back, and he means it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import { RtcTransport } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { clearBench, click, draw, menu, page, playing, until, wait } from './bootTestkit'
import { NetHostSession } from './netHost'
import { closeTab, openTab, tab } from './tabTestkit'

vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())

let hub: Hub
let touched: boolean
beforeEach(() => {
  hub = new Hub()
  localStorage.clear()
  sessionStorage.clear()
  touched = false
  Object.defineProperty(navigator, 'userActivation', { configurable: true, get: () => ({ hasBeenActive: touched }) })
  HTMLElement.prototype.getClientRects = function (this: HTMLElement) {
    return (this.isConnected ? [{}] : []) as never
  }
})
afterEach(() => {
  clearBench()
  closeTab()
  Reflect.deleteProperty(navigator, 'userActivation')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const line = (code: string): RtcTransport => new RtcTransport(new WsTransport('host', `online-${code}`, 'ws://relay/ws', hub.connect))
const odile = async (code = 'K7QX'): Promise<NetHostSession> => {
  const host = new NetHostSession(7, 'Odile', { sample: () => emptyInput() }, line(code))
  await host.start()
  return host
}
const role = (name: string): HTMLElement | null => document.querySelector(`[data-role="${name}"]`)
const open = async (path: string): Promise<void> => {
  vi.resetModules()
  closeTab() // the page before this one
  page(path)
  openTab()
  const { connect } = hub
  vi.stubGlobal('WebSocket', function (url: string) {
    return connect(url)
  })
  await import('../main')
}
/** A key, or a thumb that lands on nothing. */
const touch = async (): Promise<void> => {
  touched = true
  window.dispatchEvent(new Event('pointerup'))
  await wait(80)
}

describe('Back, in the lobby one was asked into', () => {
  it.each([
    ['the button was the first thing they touched', false],
    ['they had touched the page before', true],
  ])('%s: it is the menu, and not the question again', async (_, before) => {
    const host = await odile()
    await open('/?join=K7QX&name=Bram')
    await until(() => role('invited'))
    if (before) await touch()
    click('Join K7QX')
    await touch()
    await until(() => host.lobbyPlayers().length === 2)
    const went = vi.spyOn(location, 'assign').mockImplementation(() => {})
    tab.go(-1)
    await until(() => went.mock.calls.length > 0)
    expect(new URL(String(went.mock.calls[0][0])).search).toBe('?name=Bram')
    expect(location.search).toBe('?name=Bram') // loaded again just now, it asks nothing either
  })
})

describe('"Back to menu", in a tab that was somewhere before', () => {
  it('in another room: it is the menu, and nobody knocks there', async () => {
    const host = await odile()
    await open('/?join=K7QX')
    await until(() => role('invited'))
    click('Join K7QX')
    await until(() => host.lobbyPlayers().length === 2)
    window.dispatchEvent(new Event('pagehide'))
    await until(() => host.lobbyPlayers().length === 1)
    await open('/?join=K7CU')
    await until(() => role('invited'))
    const { length } = hub.dials
    click('Back to menu')
    await until(() => role('start-menu') ?? role('lobby'))
    await wait(60)
    expect([!!role('start-menu'), !!role('lobby'), hub.dials.length - length]).toEqual([true, false, 0])
    await open('/') // and it stays the menu
    await until(() => role('start-menu') ?? role('lobby'))
    expect(role('start-menu')).not.toBeNull()
  })

  it('in a run of their own: it is the menu, with that run on it', async () => {
    await open('/?draft=off')
    await menu()
    click('Solo run')
    await playing()
    draw(120)
    const { markMidRun } = await import('./backToRun')
    markMidRun(sessionStorage, '1')
    window.dispatchEvent(new Event('pagehide'))
    await open('/?join=K7QX')
    await until(() => role('invited'))
    click('Back to menu')
    await until(() => role('start-menu') ?? role('pause-button'))
    expect(role('pause-button')).toBeNull()
    expect(role('start-menu')!.textContent).toMatch(/back to/i)
  })
})

describe('put by, and given back as it was', () => {
  /** To another page, and Back: the browser had kept this one. */
  const wentAndCame = (): void => {
    window.dispatchEvent(new Event('pagehide'))
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
  }
  const next = async (): Promise<string> => {
    window.dispatchEvent(new Event('pagehide'))
    await open('/')
    await until(() => role('start-menu') ?? role('lobby'))
    return role('lobby') ? 'on the way in' : 'the menu'
  }

  it('the question: whoever says yes to it is still on the way when they load the page again', async () => {
    await open('/?join=K7QX')
    await until(() => role('invited'))
    wentAndCame()
    click('Join K7QX')
    await until(() => role('lobby'))
    expect(await next()).toBe('on the way in')
    expect(await next()).toBe('on the way in') // and is not led there as somebody else
  })

  it('the question: whoever says no to it is nowhere, and not in the room before that either', async () => {
    sessionStorage.setItem('sporefall.inroom', `join K7CU ${Date.now()}`)
    await open('/?join=K7QX')
    await until(() => role('invited'))
    wentAndCame()
    click('Back to menu')
    await menu()
    wentAndCame()
    expect(await next()).toBe('the menu')
  })

  it('a second going does not unsay the first: who was in is a guest of the room, and not one who asks', async () => {
    const host = await odile()
    await open('/?join=K7QX')
    await until(() => role('invited'))
    click('Join K7QX')
    await until(() => host.lobbyPlayers().length === 2)
    await until(() => role('lobby')?.textContent?.includes('waiting for host'))
    window.dispatchEvent(new Event('pagehide'))
    const mark = JSON.stringify({ ...sessionStorage })
    expect(mark).toContain('join K7QX')
    window.dispatchEvent(new Event('pagehide')) // it loads itself anew
    expect(JSON.stringify({ ...sessionStorage })).toBe(mark)
  })
})
