// @vitest-environment happy-dom
//
// The real main.ts in a tab that had chairs in it before.

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { click, draw, me, menu, page, playing, press, wait, world } from './bootTestkit'
import { closeTab, openTab, tab } from './tabTestkit'

vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { hasBeenActive: false } })
  // happy-dom draws nothing, and so nothing has a place.
  HTMLElement.prototype.getClientRects = function (this: HTMLElement) {
    return (this.isConnected && !this.closest('[style*="display: none"]') ? [{}] : []) as never
  }
})
afterEach(() => {
  closeTab()
  vi.unstubAllGlobals()
})

/** Somebody's finger: what it did is done, and the page knows that somebody is there. */
const settle = async (): Promise<void> => {
  Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { hasBeenActive: true } })
  await wait(70)
  draw(2)
}
const back = async (): Promise<void> => {
  tab.go(-1)
  await wait(5)
  draw(2)
}
const start = async (at = '/?seed=3'): Promise<void> => {
  page(at)
  openTab()
  await import('../main')
  await menu()
}
const run = async (): Promise<void> => {
  click('Solo run')
  await settle()
  await playing()
  draw(2)
  delete me().playerCtl!.draft
}
const paused = (): boolean => {
  const { tick } = world()
  draw(10)
  return world().tick === tick
}

it('Back in a run is the pause card, and once more is out', async () => {
  await start()
  await run()
  expect(paused()).toBe(false)
  await back()
  expect([paused(), tab.out]).toEqual([true, false])
  click('Resume')
  await settle()
  expect(paused()).toBe(false)
  await back()
  expect([paused(), tab.out]).toEqual([true, false])
  await back()
  expect(tab.out).toBe(true)
})

it('the card is up already: one Back is out', async () => {
  await start()
  await run()
  press('pause-button')
  await settle()
  expect(paused()).toBe(true)
  await back()
  expect(tab.out).toBe(true)
})

it('before a run it closes what was opened, and the menu itself holds nobody', async () => {
  await start()
  window.dispatchEvent(new Event('pointerup'))
  await settle()
  expect(tab.pages.length).toBe(1)
  for (const [opens, what] of [
    ['menu-test-scenarios', '[data-role="test-scenarios"]'],
    ['menu-settings', ''],
  ]) {
    press(opens)
    await settle()
    if (what) expect(document.querySelector(what)).not.toBeNull()
    await back()
    if (what) expect(document.querySelector(what)).toBeNull()
    expect(tab.out).toBe(false)
  }
  await back()
  expect(tab.out).toBe(true)
})

it('the last screen is no place to be held', async () => {
  await start()
  await run()
  world().revivesLeft = 0
  me().dead = true
  me().health!.hp = 0
  draw(200)
  expect(world().gameOver).toBe(true)
  await back()
  expect(tab.out).toBe(true)
})

it('a page that a film drives leaves Back alone', async () => {
  await start('/?seed=3&e2e=1')
  await run()
  window.dispatchEvent(new Event('pointerup'))
  await settle()
  expect(tab.pages.length).toBe(1)
})
