// @vitest-environment happy-dom
//
// Bram looks at the clouds, and comes back into a corridor that was his alone. The real
// page, from the start menu, on a relay in the drawer: it goes, and the browser gives it
// back; and then the page after it, in the same tab.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Entity } from '../game/entity'
import { emptyInput } from '../game/types'
import { RtcTransport } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { answered, clearBench, click, draw, glass, menu, page, playing, press, until, wait, world } from './bootTestkit'
import { PLACE_LOCK } from './keptPlace'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import { NO_HOST_MS } from './onlineSession'

vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())

let hub: Hub
const reload = vi.fn()
beforeEach(() => {
  hub = new Hub()
  localStorage.clear()
  sessionStorage.clear()
  reload.mockClear()
  vi.spyOn(location, 'reload').mockImplementation(reload)
  const locks = { request: (_: string, __: LockOptions, held: (lock: object) => unknown) => Promise.resolve(held({})) }
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks })
})
afterEach(() => {
  clearBench()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'locks')
})

const nobody = { sample: () => emptyInput() }
const CODE = 'K7QX'
const line = (role: 'host' | 'client', code = CODE): RtcTransport => new RtcTransport(new WsTransport(role, `online-${code}`, 'ws://relay/ws', hub.connect))
/** `deaf`: the relay does not pick up, so this page is on its way for as long as it lives. */
const open = async (path = '/', deaf = false): Promise<void> => {
  vi.resetModules()
  page(path)
  // No browser shuts the page before this one: it may still be dialling. Its own relay, then.
  const { connect } = hub
  vi.stubGlobal('WebSocket', function (url: string) {
    if (!deaf) return connect(url)
    return { readyState: 0, send: () => {}, close: () => {}, addEventListener: () => {} }
  })
  await import('../main')
}
/** Loaded, on its way in, and loaded again before it is there. */
const thumb = async (): Promise<void> => {
  await open('/', true)
  await until(() => shown('lobby'))
  expect(shown('start-menu')).toBe(false)
  expect(shown('pause-button')).toBe(false)
  goes()
  clearBench() // or it goes on ringing on the next page's line
}
const shown = (role: string): boolean => !!document.querySelector(`[data-role="${role}"]`)
const goes = (): boolean => window.dispatchEvent(new Event('pagehide'))
const givenBack = (): boolean => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
const crewOf = (w: { entities: Entity[] }): Entity[] => w.entities.filter((e) => e.playerCtl)

const online = async (): Promise<void> => {
  await menu()
  click('Play online')
  await answered()
  await until(() => shown('online-host'))
}
/** Odile hosts, and Bram's phone is the page. */
const bramsPage = async (): Promise<{ host: NetHostSession; together: (n: number) => Promise<void> }> => {
  const host = new NetHostSession(7, 'Odile', nobody, line('host'))
  await host.start()
  await open()
  await online()
  document.querySelector<HTMLInputElement>('[data-role="online-code"]')!.value = CODE
  press('online-join')
  await until(() => host.lobbyPlayers().length === 2)
  host.beginGame()
  const together = async (n: number): Promise<void> => {
    for (let i = 0; i < n; i++) {
      host.tick()
      draw()
      await wait(2)
    }
  }
  for (let i = 0; i < 100 && !shown('pause-button'); i++) await together(1)
  await together(20)
  expect(crewOf(host.world)).toHaveLength(2)
  return { host, together }
}
/** Bram's phone is somewhere else, and the page is Odile's. */
const odilesPage = async (): Promise<{ friend: NetClientSession; code: string; together: (n: number) => Promise<void> }> => {
  await open()
  await online()
  press('online-host')
  await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Start game'))
  const code = document.querySelector('#room-code')!.textContent!
  const friend = new NetClientSession('Bram', nobody, line('client', code))
  await friend.start()
  await until(() => friend.phase === 'lobby')
  const together = async (n: number): Promise<void> => {
    for (let i = 0; i < n; i++) {
      draw()
      friend.tick()
      await wait(2)
    }
  }
  return { friend, code, together }
}

describe('a friend', () => {
  it('comes back into the run they left, in the body they left', async () => {
    const { host, together } = await bramsPage()
    const bram = crewOf(host.world).find((e) => e.playerCtl!.playerId === 1)!
    bram.playerCtl!.cash = 77
    goes()
    await together(20)
    expect(reload).not.toHaveBeenCalled()
    givenBack()
    expect(reload).toHaveBeenCalledTimes(1)

    await open() // what the browser does with that
    for (let i = 0; i < 200 && !shown('pause-button'); i++) await together(1)
    await together(30)
    expect(shown('start-menu')).toBe(false)
    const crew = crewOf(host.world)
    expect(crew.map((e) => e.id)).toContain(bram.id)
    expect(crew).toHaveLength(2)
    expect(crewOf(world()).find((e) => e.playerCtl!.playerId === 1)!.playerCtl!.cash).toBe(77)
  })

  it('reads why, when the run they left is no more, and the menu is the next page', async () => {
    const { host, together } = await bramsPage()
    goes()
    await together(5)
    await host.close()
    givenBack()
    const set = globalThis.setTimeout
    vi.stubGlobal('setTimeout', (f: () => void, ms?: number) => set(f, ms === NO_HOST_MS ? 50 : ms))
    void open()
    await until(() => document.querySelector('[data-role="lobby"]')?.textContent?.includes('Nobody is hosting K7QX any more'))
    vi.stubGlobal('setTimeout', set)
    goes()
    await open()
    await menu()
  })

  it('keeps the page that told them how it ended', async () => {
    const { host, together } = await bramsPage()
    await host.close()
    await together(20)
    expect(document.body.textContent).toContain('HOST LEFT')
    goes()
    givenBack()
    expect(reload).not.toHaveBeenCalled()
    await open()
    await menu()
  })

  it('and loads it again on the way in, three times over, for it takes so long: still goes in there', async () => {
    const { host, together } = await bramsPage()
    const bram = crewOf(host.world).find((e) => e.playerCtl!.playerId === 1)!
    goes()
    for (let i = 0; i < 3; i++) await thumb()
    await open()
    for (let i = 0; i < 200 && !shown('pause-button'); i++) await together(1)
    await together(30)
    expect(shown('start-menu')).toBe(false)
    expect(crewOf(host.world).map((e) => e.id)).toContain(bram.id)
    expect(crewOf(host.world)).toHaveLength(2)
  })

  it('and has had enough of it on the way in: "Back to menu" is the menu', async () => {
    await bramsPage()
    goes()
    await open('/', true)
    await until(() => shown('lobby'))
    const menus = vi.spyOn(location, 'assign').mockImplementation(() => void goes())
    click('Back to menu')
    await until(() => menus.mock.calls.length)
    clearBench()
    await open()
    await menu()
  })

  it('and picks a run of their own instead: that is what the tab knows from then on', async () => {
    const { host } = await bramsPage()
    goes()
    await host.close()
    await open('/?mode=solo&seed=7')
    await playing()
    goes()
    await open()
    await menu()
  })

  it('needs a new page, and is back with them without the menu', async () => {
    const { host, together } = await bramsPage()
    const { goOwnWay } = await import('./ownWay')
    goOwnWay(goes, true)
    await open()
    for (let i = 0; i < 200 && !shown('pause-button'); i++) await together(1)
    expect(shown('start-menu')).toBe(false)
    expect(crewOf(host.world)).toHaveLength(2)
  })

  it('who went for good is not fetched back, but does not find a dead station either', async () => {
    const { together } = await bramsPage()
    press('pause-button')
    await together(3)
    const { goOwnWay } = await import('./ownWay')
    goOwnWay(goes)
    givenBack()
    expect(reload).toHaveBeenCalledTimes(1)
    await open()
    await menu()
  })

  it('whose tab was copied sits in the run once: the copy stands before the menu', async () => {
    const { host, together } = await bramsPage()
    goes()
    const mark = { ...sessionStorage }
    await open()
    for (let i = 0; i < 200 && !shown('pause-button'); i++) await together(1)
    Object.assign(sessionStorage, mark)
    Object.assign(navigator.locks, { query: () => Promise.resolve({ held: [{ name: PLACE_LOCK }] }) })
    await open()
    await menu()
    expect(crewOf(host.world)).toHaveLength(2)
  })

  it('who comes back the next day stands before the menu', async () => {
    const { host } = await bramsPage()
    goes()
    const dials = hub.dials.length
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 24 * 3_600_000)
    await open()
    await menu()
    expect(hub.dials).toHaveLength(dials) // and has knocked nowhere
    expect(host.lobbyPlayers().length).toBeLessThanOrEqual(2)
  })

  it('and a link says where to instead', async () => {
    await bramsPage()
    goes()
    givenBack()
    await open('/?mode=solo&seed=7')
    await playing()
    expect(world().seed).toBe(7)
    expect(crewOf(world())).toHaveLength(1)
  })
})

describe('the host', () => {
  it('finds the friends who wait, in the same room', async () => {
    const { friend, code, together } = await odilesPage()
    click('Start game')
    await playing()
    await together(60)
    const ids = crewOf(world()).map((e) => e.id)
    expect(ids).toHaveLength(2)
    goes()
    await together(5)
    expect(friend.hostLeft).toBe(false)
    givenBack()
    expect(reload).toHaveBeenCalledTimes(1)

    const before = hub.dials.length
    await open()
    await until(() => (friend.tick(), shown('pause-button')))
    await together(60)
    expect(shown('start-menu')).toBe(false)
    expect(hub.dials.slice(before).some((d) => d.includes(code))).toBe(true)
    expect(crewOf(world()).map((e) => e.id)).toEqual(ids)
    expect(friend.phase).toBe('playing')
  })

  it('who needs a new page, for the phone has taken the picture, is back with them as well', async () => {
    const { friend, together } = await odilesPage()
    click('Start game')
    await playing()
    await together(60)
    const ids = crewOf(world()).map((e) => e.id)
    glass.gone = true
    for (let i = 0; i < 400 && !shown('no-picture'); i++) await together(1)
    expect(document.querySelector('[data-role="no-picture"]')!.textContent).toContain('Your friends wait for you.')
    document.querySelector<HTMLElement>('[data-role="no-picture"] button')!.click()
    expect(reload).toHaveBeenCalledTimes(1)
    goes()
    await together(5)
    expect(friend.hostLeft).toBe(false)
    await open()
    await until(() => (friend.tick(), shown('pause-button')))
    await together(60)
    expect(crewOf(world()).map((e) => e.id)).toEqual(ids)
    expect(friend.phase).toBe('playing')
  })

  it('and loads the page again before the room is open: the friends still wait', async () => {
    const { friend, together } = await odilesPage()
    click('Start game')
    await playing()
    await together(60)
    const ids = crewOf(world()).map((e) => e.id)
    goes()
    for (let i = 0; i < 2; i++) {
      await thumb()
      await together(5)
      expect(friend.hostLeft).toBe(false)
    }
    await open()
    await until(() => (friend.tick(), shown('pause-button')))
    await together(60)
    expect(crewOf(world()).map((e) => e.id)).toEqual(ids)
    expect(friend.phase).toBe('playing')
  })

  it('and has had enough of it before the room is open: the menu, with the way back on it', async () => {
    await odilesPage()
    click('Start game')
    await playing()
    goes()
    await open('/', true)
    await until(() => shown('lobby'))
    const menus = vi.spyOn(location, 'assign').mockImplementation(() => void goes())
    click('Back to menu')
    click('Stop hosting? Press again')
    await until(() => menus.mock.calls.length)
    clearBench()
    await open()
    await menu()
    expect(document.body.textContent).toContain('Back to your game')
  })

  it.each([0, 4, 16])('or %i ms after it has rung at the relay: nobody reads that the host left', async (ms) => {
    const { friend, together } = await odilesPage()
    click('Start game')
    await playing()
    await together(60)
    const ids = crewOf(world()).map((e) => e.id)
    goes()
    const before = hub.dials.length
    await open()
    await until(() => hub.dials.length > before)
    await wait(ms)
    goes()
    await together(20)
    expect(friend.hostLeft).toBe(false)
    await open()
    await until(() => (friend.tick(), shown('pause-button')))
    await together(60)
    expect(crewOf(world()).map((e) => e.id)).toEqual(ids)
    expect(friend.phase).toBe('playing')
  })

  it('who had not begun has closed the room, and stands before the menu', async () => {
    const { friend } = await odilesPage()
    goes()
    await until(() => friend.over)
    givenBack()
    expect(reload).toHaveBeenCalledTimes(1)
    await open()
    await menu()
  })
})

describe('a run of one’s own', () => {
  it('comes back as it was', async () => {
    await open()
    await menu()
    click('Solo run')
    await playing()
    goes()
    givenBack()
    draw(5)
    expect(reload).not.toHaveBeenCalled()
  })
})
