// @vitest-environment happy-dom
//
// A new crew relieves the old one in the night. The old crew may go home when the new one
// says "ready", and not before. An impatient captain sends the new crew away if the word
// is long in coming, so to him it is said at the door.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { menu, night, page, until, wait } from './bootTestkit'

const app = vi.hoisted(() => ({
  installed: true,
  /** The picture hangs in the air until this is called. */
  hold: undefined as Promise<void> | undefined,
  said: [] as string[],
  notifyAppReady: () => {
    app.said.push('ready')
    return Promise.resolve()
  },
  addListener: () => Promise.resolve({ remove: () => Promise.resolve() }),
}))
vi.mock('@capacitor/core', async (real) => ({
  ...(await real<object>()),
  Capacitor: { isNativePlatform: () => app.installed, getPlatform: () => (app.installed ? 'android' : 'web'), isPluginAvailable: () => app.installed },
}))
vi.mock('@capgo/capacitor-updater', () => ({ CapacitorUpdater: app }))
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())
vi.mock('../render/renderer', async () => {
  const { createRenderer } = (await import('./bootTestkit')).noPicture()
  return {
    createRenderer: async (mount: HTMLElement) => {
      await app.hold
      return createRenderer(mount)
    },
  }
})

const PATIENT = 'Mozilla/5.0 (Linux; Android 14; wv) SporefallReadyWait/60'
const OLD = 'Mozilla/5.0 (Linux; Android 14; wv)'

const hear = (): void => {} // the page throws on, for the console
beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  sessionStorage.clear()
  Object.assign(app, { installed: true, hold: undefined, said: [] })
  process.on('unhandledRejection', hear)
})
afterEach(() => {
  process.off('unhandledRejection', hear)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const opens = async (userAgent: string): Promise<void> => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
  page('/')
  Object.assign(window, { __bootAllIn: () => app.said.push('all in') })
  await import('../main')
}
const card = (): unknown => document.querySelector('[data-role="boot-error"]')

describe('an app that waits', () => {
  it('hears "ready" once, after all parts are in', async () => {
    let come = (): void => {}
    app.hold = new Promise((done) => (come = done))
    await opens(PATIENT)
    await wait(100)
    expect(app.said, 'nothing is in yet').toEqual([])
    come()
    await menu()
    expect(app.said).toEqual(['all in', 'ready'])
  })

  it('never hears it from a build that cannot start', async () => {
    const start = opens(PATIENT)
    night.broken = true
    await start
    await until(card)
    await wait(100)
    expect(app.said).toEqual([])
  })
})

describe('an app from before', () => {
  it('hears it at the door, however long the parts take, and once', async () => {
    let come = (): void => {}
    app.hold = new Promise((done) => (come = done))
    await opens(OLD)
    expect(app.said).toEqual(['ready'])
    come()
    await menu()
    expect(app.said).toEqual(['ready', 'all in'])
  })
})

it('a browser says it to nobody, whatever it calls itself', async () => {
  app.installed = false
  await opens(PATIENT)
  await menu()
  expect(app.said).toEqual(['all in'])
})
