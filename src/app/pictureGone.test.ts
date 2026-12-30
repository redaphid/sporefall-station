// @vitest-environment happy-dom
//
// Lights out on Deck Nine, and not the station's doing. The clock on the wall stopped
// with them. When they came on again it said the same minute, and nobody had moved.
//
// What a run does while the phone has taken the picture away (render/lostPicture.ts),
// on the real page: main.ts from the start menu to the frame loop.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import { BroadcastChannelTransport } from '../net/transport/broadcastChannelTransport'
import { Hub } from '../net/transport/testRelay'
import { DARK_S } from '../ui/noPicture'
import { answered, click, draw, glass, me, menu, page, playing, press, until, wait, world } from './bootTestkit'
import { NetHostSession } from './netHost'
import { SAVE_KEY } from './persistence'

vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
})

const solo = async (path = '/'): Promise<void> => {
  page(path)
  await import('../main')
  if (path === '/') {
    await menu()
    click('Solo run')
  }
  await playing()
  draw(60)
}
const card = (): HTMLElement | null => document.querySelector('[data-role="no-picture"]')
const paused = (): boolean => (document.querySelector<HTMLElement>('.sf-pause')?.style.display ?? 'none') !== 'none'
/** As many frames as fill `s` seconds. */
const seconds = (s: number): void => draw(Math.ceil(s * 30))

describe('alone, by hand', () => {
  it('not a tick goes by, and they come back to the pause card', async () => {
    await solo()
    const { tick } = world()
    glass.gone = true
    seconds(3)
    expect(world().tick).toBe(tick)
    expect(paused()).toBe(true)
    glass.gone = false
    seconds(1)
    expect(world().tick).toBe(tick)
    click('Resume')
    seconds(1)
    expect(world().tick).toBeGreaterThan(tick + 20)
  })

  it('a Resume pressed in the dark holds: the card does not jump up at them again', async () => {
    await solo()
    glass.gone = true
    draw(2)
    click('Resume')
    draw(2)
    expect(paused()).toBe(false)
    const { tick } = world()
    seconds(2)
    expect(world().tick).toBe(tick) // and still nobody is hit by what they cannot see
    glass.gone = false
    seconds(1)
    expect(world().tick).toBeGreaterThan(tick + 20)
  })

  it('the time in the dark is not made up for afterwards', async () => {
    await solo()
    glass.gone = true
    draw(2)
    click('Resume')
    seconds(5)
    const { tick } = world()
    glass.gone = false
    draw(1)
    expect(world().tick - tick).toBeLessThanOrEqual(2)
  })

  it('it never comes back: words, and the run is kept as it is now', async () => {
    await solo()
    localStorage.removeItem(SAVE_KEY)
    glass.gone = true
    seconds(DARK_S - 1)
    expect(card()).toBeNull()
    seconds(2)
    expect(card()!.textContent).toContain('Your run is kept.')
    const reload = vi.spyOn(location, 'reload').mockImplementation(() => {})
    card()!.querySelector('button')!.click()
    expect(reload).toHaveBeenCalledTimes(1)
    expect((JSON.parse(localStorage.getItem(SAVE_KEY)!) as { world: { tick: number } }).world.tick).toBe(world().tick)
  })

  it('nor is there a run to keep once it is over', async () => {
    await solo()
    world().revivesLeft = 0
    Object.assign(me(), { dead: true })
    seconds(2)
    expect(world().gameOver).toBe(true)
    glass.gone = true
    seconds(DARK_S + 1)
    expect(card()!.textContent).toContain('The picture is gone')
    expect(card()!.textContent).not.toMatch(/kept/)
  })

  it('nobody is told so while they look at something else', async () => {
    await solo()
    glass.gone = true
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    seconds(DARK_S * 3)
    expect(card()).toBeNull()
  })
})

describe('a run that a link plays', () => {
  it('waits, but opens no card, and does not say that it is kept', async () => {
    await solo('/?mode=solo&seed=7')
    const { tick } = world()
    glass.gone = true
    seconds(DARK_S + 1)
    expect(world().tick).toBe(tick)
    expect(card()!.textContent).not.toMatch(/kept/)
    glass.gone = false
    draw(2)
    expect(card()).toBeNull()
  })
})

describe('with friends', () => {
  afterEach(() => void Reflect.deleteProperty(navigator, 'locks'))

  it('the station of a host runs on, and the words say what a new page would cost', async () => {
    const hub = new Hub()
    page('/')
    vi.stubGlobal('WebSocket', function (url: string) {
      return hub.connect(url)
    })
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, __: LockOptions, held: (lock: object) => unknown) => Promise.resolve(held({})) } })
    await import('../main')
    await menu()
    click('Play online')
    await answered()
    await until(() => document.querySelector('[data-role="online-host"]'))
    press('online-host')
    await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Start game'))
    click('Start game')
    await playing()
    const alone = async (n: number): Promise<void> => {
      for (let i = 0; i < n; i++) {
        draw()
        await wait(1)
      }
    }
    await alone(60)
    const { tick } = world()
    glass.gone = true
    await alone(30 * (DARK_S + 1))
    expect(world().tick - tick).toBeGreaterThan(DARK_S * 25)
    expect(paused()).toBe(false)
    expect(card()!.textContent).toContain('Your friends lose the room with this page.')
  })

  it('a guest keeps the seat, and reads that there is a way back', async () => {
    const host = new NetHostSession(7, 'Ann', { sample: () => emptyInput() }, new BroadcastChannelTransport('host', 'dark', 1, 0))
    await host.start()
    page('/?mode=join&transport=tabs&room=dark')
    await import('../main')
    await until(() => host.lobbyPlayers().length === 2)
    host.beginGame()
    await until(() => document.querySelector('[data-role="pause-button"]'))
    const together = async (n: number): Promise<void> => {
      for (let i = 0; i < n; i++) {
        host.tick()
        draw()
        await wait(1)
      }
    }
    await together(40)
    const { tick } = world()
    glass.gone = true
    await together(30 * (DARK_S + 1))
    expect(world().tick).toBeGreaterThan(tick + DARK_S * 25)
    expect(host.world.entities.filter((e) => e.playerCtl)).toHaveLength(2)
    expect(card()!.textContent).toContain('Your friends play on, and you can join them again.')
  })
})
