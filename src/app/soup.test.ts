// @vitest-environment happy-dom
// Two phones on a kitchen table, both on the website. "Host co-op" said "Waiting for
// players…" to one of them, and "Can't join from this browser" stood on the other. They
// waited for each other until the soup was cold.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Hub } from '../net/transport/testRelay'
import { answered, click, menu, page, until } from './bootTestkit'
import { parseRoomCode } from './roomCode'

vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())
const native = vi.hoisted(() => ({ yes: false, hosts: 0 }))
vi.mock('@capacitor/core', async (load) => {
  const real = await load<typeof import('@capacitor/core')>()
  return { ...real, Capacitor: Object.assign(Object.create(real.Capacitor), { isNativePlatform: () => native.yes }) }
})
vi.mock('../net/transport/bleTransport', async (load) => ({
  ...(await load<object>()),
  BleHostTransport: class {
    constructor() {
      native.hosts++
    }
    start = (): Promise<void> => Promise.reject(new Error('no radio on this bench'))
    stop = (): Promise<void> => Promise.resolve()
    onMessage = (): void => {}
    onPeer = (): void => {}
  },
}))

let hub: Hub
beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  sessionStorage.clear()
  Object.assign(native, { yes: false, hosts: 0 })
  hub = new Hub()
  vi.stubGlobal('WebSocket', function (url: string) {
    return hub.connect(url)
  })
})
afterEach(() => void Reflect.deleteProperty(navigator, 'bluetooth'))

const role = (name: string): HTMLElement | null => document.querySelector(`[data-role="${name}"]`)
const told = (): boolean => !!role('host-unsupported')
const taps = async (path = '/'): Promise<void> => {
  page(path)
  await import('../main')
  await menu()
  click('Host co-op')
  await answered()
}
const labels = (): string[] => [...role('host-unsupported')!.querySelectorAll('button')].map((b) => b.textContent!)

describe('"Host co-op" on the website', () => {
  it('is no room that nobody can enter', async () => {
    await taps()
    await until(told)
    expect(role('lobby')).toBeNull()
    expect(document.body.textContent).not.toContain('Waiting for players')
    expect(labels()).toEqual(['Host online game', 'Back to menu'])
    expect(hub.dials).toHaveLength(0) // and nothing goes out before they say so
  })

  it('and one tap on there is a code to call out', async () => {
    await taps()
    await until(told)
    click('Host online game')
    await until(() => document.querySelector('#room-code')?.textContent)
    const code = document.querySelector('#room-code')!.textContent!
    expect(parseRoomCode(code)).toBe(code)
    expect(hub.dials[0]).toContain(code)
    expect(told()).toBe(false)
    expect(role('online-menu')).toBeNull()
  })

  it('Back is the menu, and the menu is as it was', async () => {
    await taps()
    await until(told)
    click('Back to menu')
    await until(() => role('start-menu'))
    expect(told()).toBe(false)
    click('Host co-op')
    await answered()
    await until(told)
  })

  it('whoever can join from another tab can host in one', async () => {
    Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: { getAvailability: () => Promise.resolve(true) } })
    await taps()
    await until(told)
    expect(labels()).toEqual(['Host online game', 'Back to menu', 'Another tab in this browser'])
    click('Another tab in this browser')
    await until(() => document.body.textContent!.includes('Waiting for players'))
    expect(hub.dials).toHaveLength(0)
  })

  it.each(['/?room=camp', '/?transport=tabs', '/?mode=host'])('a link that says where to is taken at its word: %s', async (path) => {
    page(path)
    await import('../main')
    if (!path.includes('mode')) {
      await menu()
      click('Host co-op')
      await answered()
    }
    await until(() => document.body.textContent!.includes('Waiting for players'))
    expect(told()).toBe(false)
  })
})

describe('"Host co-op" in the Android app', () => {
  it('goes on the air, and nobody is asked anything', async () => {
    native.yes = true
    await taps()
    await until(() => native.hosts)
    expect(told()).toBe(false)
  })
})
