// @vitest-environment happy-dom
//
// The kitchen table again, with the whole page on it: the real main.ts, and a lock on the
// screen that counts.

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Hub } from '../net/transport/testRelay'
import { CALM_FPS, CALM_S, LEFT_S } from './atRest'
import { click, draw, glass, me, menu, page, playing, press, until, wait, world } from './bootTestkit'

vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())

const FPS = 30 // of the bench
let lit = 0

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  lit = 0
  const request = () => {
    lit++
    const lock = Object.assign(new EventTarget(), { release: () => Promise.resolve(void lit--) })
    return Promise.resolve(lock)
  }
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } })
})
afterEach(() => vi.unstubAllGlobals())

const run = async (at = '/?seed=3'): Promise<void> => {
  page(at)
  await import('../main')
  await menu()
  expect(lit).toBe(0) // the menu may go dark, as it always could
  click('Solo run')
  await playing()
  draw(2)
  delete me().playerCtl!.draft
  await wait(1)
}
/** Pictures drawn in the next `seconds`, by the second. */
const pace = (seconds: number): number => {
  const before = glass.alphas.length
  draw(seconds * FPS)
  return (glass.alphas.length - before) / seconds
}

it('a run is lit and drawn at every turn; a paused one is not, and comes back whole', async () => {
  await run()
  expect(lit).toBe(1)
  expect(pace(2)).toBe(FPS)

  press('pause-button')
  draw(CALM_S * FPS + 2)
  const still = pace(4)
  expect(still).toBeGreaterThanOrEqual(CALM_FPS * 0.7)
  expect(still).toBeLessThanOrEqual(CALM_FPS)
  draw((LEFT_S - 10) * FPS)
  await wait(1)
  expect(lit).toBe(1)
  draw(10 * FPS)
  await wait(1)
  expect(lit).toBe(0)
  const tick = world().tick

  click('Resume')
  draw(3)
  await wait(1)
  expect(lit).toBe(1)
  expect(pace(2)).toBe(FPS)
  expect(world().tick).toBeGreaterThan(tick)
})

it('a run nobody touches is still a run', async () => {
  await run()
  for (const e of world().entities) if (e.ai) e.dead = true
  draw((LEFT_S + 20) * FPS)
  await wait(1)
  expect(world().gameOver).toBeFalsy()
  expect(lit).toBe(1)
  expect(pace(1)).toBe(FPS)
})

it('the last card is drawn at full pace, and may go dark', async () => {
  await run()
  world().revivesLeft = 0
  Object.assign(me(), { dead: true })
  me().health!.hp = 0
  draw(5)
  await until(() => world().gameOver)
  draw((LEFT_S - 5) * FPS)
  expect(pace(1)).toBe(FPS)
  await wait(1)
  expect(lit).toBe(1)
  draw(10 * FPS)
  await wait(1)
  expect(lit).toBe(0)
})

it('a host with the menu up carries the others: lit, and drawn at every turn', async () => {
  const hub = new Hub()
  page('/')
  vi.stubGlobal('WebSocket', function (url: string) {
    return hub.connect(url)
  })
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_: string, __: LockOptions, held: (lock: object) => unknown) => Promise.resolve(held({})) } })
  await import('../main')
  await menu()
  click('Play online')
  await until(() => document.querySelector('[data-role="online-host"]'))
  press('online-host')
  await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Start game'))
  click('Start game')
  await playing()
  draw(2)
  press('pause-button')
  draw((LEFT_S + 5) * FPS)
  await wait(1)
  expect(lit).toBe(1)
  expect(pace(1)).toBe(FPS)
  Reflect.deleteProperty(navigator, 'locks')
})
