// @vitest-environment happy-dom
//
// Three letters in, Odile thinks better of it. She does what one does on a phone, and there
// are four friends in her room.

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import { RtcTransport } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { answered, clearBench, click, menu, page, press, until, wait } from './bootTestkit'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import { closeTab, openTab, tab } from './tabTestkit'

vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())

let hub: Hub
let touched: boolean
let went: ReturnType<typeof vi.spyOn>
beforeEach(async () => {
  hub = new Hub()
  localStorage.clear()
  sessionStorage.clear()
  vi.resetModules()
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
})

const nobody = { sample: () => emptyInput() }
const line = (as: 'host' | 'client', code = 'K7QX'): RtcTransport => new RtcTransport(new WsTransport(as, `online-${code}`, 'ws://relay/ws', hub.connect))
const role = (name: string): HTMLElement | null => document.querySelector(`[data-role="${name}"]`)
const open = async (path: string): Promise<void> => {
  page(path)
  openTab()
  went = vi.spyOn(location, 'assign').mockImplementation(() => {})
  const { connect } = hub
  vi.stubGlobal('WebSocket', function (url: string) {
    return connect(url)
  })
  await import('../main')
}
const touch = async (): Promise<void> => {
  touched = true
  window.dispatchEvent(new Event('pointerup'))
  await wait(80)
}
const back = async (): Promise<void> => {
  tab.go(-1)
  await wait(80)
}
const write = async (): Promise<void> => {
  press('say-name')
  await touch()
  document.querySelector<HTMLInputElement>('[data-role="your-name"] input')!.value = 'Odi'
}

it('a guest: Back takes the field away, with what was in it; the next one is the way out', async () => {
  const host = new NetHostSession(7, 'Odile', nobody, line('host'))
  await host.start()
  await open('/?join=K7QX')
  await until(() => role('invited'))
  click('Join K7QX')
  await touch()
  await until(() => role('say-name'))
  await write()
  await back()
  expect(role('your-name')).toBeNull()
  expect(went).not.toHaveBeenCalled()
  expect(host.lobbyPlayers().map((p) => p.name)).toEqual(['Odile', 'Player 2'])
  await back()
  expect(went).toHaveBeenCalledTimes(1)
})

it('the host: writes, goes back, writes, goes back, and the room stands', async () => {
  await open('/')
  await menu()
  click('Play online')
  await answered()
  await until(() => role('online-host'))
  press('online-host')
  await until(() => document.querySelector('#room-code')?.textContent)
  await touch()
  const friend = new NetClientSession('Bram', nobody, line('client', document.querySelector('#room-code')!.textContent!))
  await friend.start()
  await until(() => friend.phase === 'lobby')
  for (let i = 0; i < 3; i++) {
    await write()
    await back()
    expect(role('your-name')).toBeNull()
    expect(document.querySelector('#actions')!.textContent).toBe('Start gameBack to menu') // nobody has asked them whether to stop
  }
  await wait(600)
  expect([friend.phase, friend.hostLeft, went.mock.calls.length]).toEqual(['lobby', false, 0])
})
