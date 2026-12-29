// @vitest-environment happy-dom
//
// Noor stopped the station with a warden one foot in the doorway. The foot went in and
// out, in and out, thirty times a second, for as long as it took to butter the bread.

import { beforeEach, expect, it, vi } from 'vitest'
import { click, draw, glass, me, menu, page, playing, press, world } from './bootTestkit'

vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
})

/** A glass that draws 144 pictures a second: four or five to a tick. */
const FAST = 1000 / 144
const drawn = (n: number): Set<number> => {
  glass.alphas.length = 0
  draw(n, FAST)
  return new Set(glass.alphas)
}

const run = async (): Promise<void> => {
  page('/?seed=3')
  await import('../main')
  await menu()
  click('Solo run')
  await playing()
  draw(3)
  delete me().playerCtl!.draft
}

it('every picture of a paused station is the same one, however long it lasts', async () => {
  await run()
  expect(drawn(100).size).toBeGreaterThan(20)
  const last = glass.alphas.at(-1)
  const { tick } = world()
  press('pause-button')
  expect([...drawn(500)]).toEqual([last])
  expect(world().tick).toBe(tick)

  click('Resume')
  expect(drawn(100).size).toBeGreaterThan(20)
  expect(world().tick).toBeGreaterThan(tick)
  for (const at of glass.alphas) expect(at).toBeGreaterThanOrEqual(0)
  for (const at of glass.alphas) expect(at).toBeLessThan(1)
})

it('each time anew, where it stood that time', async () => {
  await run()
  const stood = new Set<number>()
  for (let i = 0; i < 6; i++) {
    drawn(31 + i)
    const last = glass.alphas.at(-1)!
    press('pause-button')
    expect([...drawn(40)]).toEqual([last])
    stood.add(last)
    click('Resume')
  }
  expect(stood.size).toBeGreaterThan(3)
})
