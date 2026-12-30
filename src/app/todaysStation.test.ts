// @vitest-environment happy-dom
//
// The button, on the real page: from the start menu into the day's station, out of it,
// back into it, and what becomes of the run they had kept.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bestOn, seedOfDay } from '../ui/today'
import { answered, click, draw, menu, page, playing, press, world } from './bootTestkit'
import { SAVE_KEY } from './persistence'

vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())

const clock = { now: Date.parse('2026-12-29T12:00:00Z') }
beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  sessionStorage.clear()
  clock.now = Date.parse('2026-12-29T12:00:00Z')
  vi.spyOn(Date, 'now').mockImplementation(() => clock.now)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const open = async (): Promise<void> => {
  page('/')
  await import('../main')
  await menu()
}
const again = async (): Promise<void> => {
  vi.resetModules()
  sessionStorage.clear() // the tab was shut
  await open()
}
const label = (start: string): string => [...document.querySelectorAll('[data-role="start-menu"] button')].map((b) => b.textContent!).find((t) => t.startsWith(start)) ?? ''
const TODAY = seedOfDay('2026-12-29')

describe("today's station", () => {
  it('is that station, says the day, and remembers the floor', async () => {
    await open()
    expect(label("Today's station")).toBe("Today's station 29 December. One map for everybody")
    click("Today's station")
    await playing()
    draw(60)
    expect(world().seed).toBe(TODAY)
    expect(bestOn('2026-12-29')).toBe(1)
  })

  it('Run it back is the same map, New map another', async () => {
    await open()
    click("Today's station")
    await playing()
    draw(5)
    press('pause-run-it-back')
    press('pause-run-it-back')
    await answered()
    draw(5)
    expect(world().seed).toBe(TODAY)
    press('pause-new-seed')
    press('pause-new-seed')
    await answered()
    draw(5)
    expect(world().seed).not.toBe(TODAY)
  })

  it('a kept run is not lost to one press, and is to two', async () => {
    await open()
    click('Solo run')
    await playing()
    draw(120)
    const { seed } = world()
    expect(seed).not.toBe(TODAY)
    window.dispatchEvent(new Event('pagehide'))
    const kept = localStorage.getItem(SAVE_KEY)
    expect(kept).toBeTruthy()
    await again()
    expect(label('Back to your solo run')).not.toBe('')
    click("Today's station")
    expect(label("Today's station")).toBe("Today's station Your kept run goes. Press again")
    expect(localStorage.getItem(SAVE_KEY)).toBe(kept)
    click("Today's station")
    await playing()
    draw(5)
    expect([world().seed, world().floor]).toEqual([TODAY, 1])
  })

  it('left lying, it is taken up again by its own name, the next day too', async () => {
    await open()
    click("Today's station")
    await playing()
    draw(120)
    const { tick } = world()
    window.dispatchEvent(new Event('pagehide'))
    clock.now += 86_400_000
    await again()
    expect(label("Back to 29 December's station")).toContain('Floor 1')
    expect(label("Today's station")).toContain('30 December')
    click("Back to 29 December's station")
    await playing()
    draw(1)
    expect(world().seed).toBe(TODAY)
    expect(world().tick).toBeGreaterThanOrEqual(tick - 60)
  })

  it('midnight at the menu: the button turns the page, and they get the day it says', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      await open()
      clock.now = Date.parse('2026-12-30T00:00:01Z')
      expect(label("Today's station")).toContain('29 December')
      vi.advanceTimersByTime(5000)
      expect(label("Today's station")).toContain('30 December')
      click("Today's station")
    } finally {
      vi.useRealTimers()
    }
    await playing()
    expect(world().seed).toBe(seedOfDay('2026-12-30'))
  })
})
