// @vitest-environment happy-dom
//
// A press settles 50 ms after it was made. The last one of a test file has no such time: its
// page is off the bench by then, and what it left due would come round where nothing lies.

import { beforeEach, expect, it, vi } from 'vitest'
import { clearBench, click, menu, page, playing, wait } from './bootTestkit'

vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
})

it('no press outlives its page', async () => {
  page('/')
  await import('../main')
  await menu()
  click('Solo run')
  await playing()
  const steps = vi.spyOn(history, 'pushState')
  const pressed = (): boolean => window.dispatchEvent(new Event('pointerup'))

  history.replaceState(null, '', '/')
  pressed()
  await wait(100)
  expect(steps, 'a press lays its step a moment later, or there is nothing to outlive').toHaveBeenCalled()

  history.replaceState(null, '', '/')
  steps.mockClear()
  pressed()
  clearBench()
  await wait(100)
  expect(steps).not.toHaveBeenCalled()

  // And the last: only the bench itself can clear this one away.
  pressed()
})
