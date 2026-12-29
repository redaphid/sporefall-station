// @vitest-environment happy-dom
// Whoever films the station may take its clock in hand and turn it a frame at a time.
// They do it late, with the run already going, by putting their own requestAnimationFrame
// in the window's place. So the loop has to ask the window anew each time.
import { expect, it, vi } from 'vitest'
import { draw, page, playing, world } from './bootTestkit'

vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())

it('hands the next frame to whoever holds the clock by now', async () => {
  page('/?mode=solo&seed=3&draft=off&e2e=1')
  await import('../main')
  await playing()
  draw(3)

  let theirs: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => theirs.push(f))
  draw() // the turns already asked for of the window

  // From here on nothing moves but by their hand.
  const { tick } = world()
  draw(5)
  expect(world().tick).toBe(tick)

  let now = performance.now() + 60_000
  for (let i = 0; i < 5; i++) {
    const due = theirs
    theirs = []
    now += 1000 / 30 + 0.01
    for (const f of due) f(now)
  }
  expect(world().tick).toBeGreaterThanOrEqual(tick + 4)
})
