// @vitest-environment happy-dom
//
// Some mornings the lights do not come up. Nobody is hurt; there is a card on the door.
// What matters is who may still get past the card: the electrician, yes. The same
// electrician every ten seconds until the summer, no.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { night, page, press, until, wait } from './bootTestkit'
import { failedStarts, MOST_TRIES } from './failedStarts'
import { SAVE_KEY } from './persistence'

const app = vi.hoisted(() => {
  const on = new Map<string, (event: unknown) => void>()
  return {
    installed: false,
    on,
    set: vi.fn<(to: { id: string }) => Promise<void>>(() => Promise.resolve()),
    notifyAppReady: () => Promise.resolve(),
    current: () => Promise.resolve({ bundle: { version: '1' } }),
    addListener: (name: string, f: (event: unknown) => void) => {
      on.set(name, f)
      return Promise.resolve({ remove: () => Promise.resolve() })
    },
  }
})
vi.mock('@capacitor/core', async (real) => ({
  ...(await real<object>()),
  Capacitor: { isNativePlatform: () => app.installed, getPlatform: () => (app.installed ? 'android' : 'web'), isPluginAvailable: () => app.installed },
}))
vi.mock('@capgo/capacitor-updater', () => ({ CapacitorUpdater: app }))
vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())

// The page throws on, for the console. That is as it should be, and here it is expected.
const heard: unknown[] = []
const hear = (why: unknown): void => void heard.push(why)
beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  sessionStorage.clear()
  app.installed = false
  app.set.mockClear()
  app.on.clear()
  heard.length = 0
  process.on('unhandledRejection', hear)
})
afterEach(() => {
  process.off('unhandledRejection', hear)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const card = (): HTMLElement | null => document.querySelector('[data-role="boot-error"]')
/** The page is loaded, for the first time or again, with a build that cannot draw here. */
const opens = async (path = '/', broken = true): Promise<void> => {
  vi.resetModules()
  page(path)
  night.broken = broken
  await import('../main')
  await until(card)
  await wait(20)
}

describe('a build that cannot start', () => {
  it('says so, and stays while there is no other', async () => {
    await opens()
    expect(card()!.textContent).toContain('no light on this deck')
    await wait(200)
    expect(night.swaps).toBe(0)
    expect(heard).toHaveLength(1)
  })

  it('gives the page to a new one, when it comes and if it was there already', async () => {
    localStorage.setItem(SAVE_KEY, 'the run of last night')
    await opens()
    await night.comes()
    expect(night.swaps).toBe(1)
    expect(localStorage.getItem(SAVE_KEY)).toBe('the run of last night')

    vi.resetModules()
    page('/')
    night.broken = true
    await import('../main')
    await night.comes() // before the card is up
    await until(card)
    await until(() => night.swaps === 1, 1000)
  })

  it('and in the installed app the same', async () => {
    app.installed = true
    await opens()
    expect(app.set).not.toHaveBeenCalled()
    app.on.get('updateAvailable')!({ bundle: { id: 'the-repair', version: '2' } })
    expect(app.set.mock.calls).toEqual([[{ id: 'the-repair' }]])
  })

  it('whose repair cannot start either does not go round and round', async () => {
    app.installed = true
    for (let day = 0; day < MOST_TRIES + 4; day++) {
      await opens()
      app.on.get('updateAvailable')!({ bundle: { id: `repair-${day}`, version: String(day) } })
      await wait(20)
    }
    expect(app.set.mock.calls.map(([to]) => to.id)).toEqual(['repair-0', 'repair-1', 'repair-2'])
    expect(card()!.textContent).toContain('The game could not start')
  })

  it('and a press on Try again is a fresh count', async () => {
    app.installed = true
    for (let day = 0; day <= MOST_TRIES; day++) await opens()
    app.on.get('updateAvailable')!({ bundle: { id: 'too-late', version: '9' } })
    expect(app.set).not.toHaveBeenCalled()
    press('boot-retry')
    await opens()
    app.on.get('updateAvailable')!({ bundle: { id: 'the-repair', version: '10' } })
    expect(app.set.mock.calls).toEqual([[{ id: 'the-repair' }]])
  })

  it('and so is a start that worked', async () => {
    for (let day = 0; day < MOST_TRIES; day++) await opens()
    await opens('/?play=nothing-by-that-name', false) // the page came up, and the link was wrong
    await opens()
    await night.comes()
    expect(night.swaps).toBe(1)
  })
})

describe('the count', () => {
  const store = (over: Partial<Storage> = {}): Storage => {
    const kept = new Map<string, string>()
    return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k), ...over } as Storage
  }
  const run = (open: () => Storage, times = MOST_TRIES + 2): boolean[] => Array.from({ length: times }, () => failedStarts(open).mayGoOn())

  it('goes as far as it says and no further', () => {
    const s = store()
    expect(run(() => s)).toEqual([true, true, true, false, false])
    failedStarts(() => s).forget()
    expect(run(() => s, 1)).toEqual([true])
  })

  it.each([
    ['none at all', () => { throw new DOMException('denied', 'SecurityError') }],
    ['no room', () => store({ setItem: () => { throw new DOMException('full', 'QuotaExceededError') } })],
    ['one that forgets', () => store({ setItem: () => {} })],
    ['one with rubbish in it', () => store({ getItem: () => 'three' })],
    ['one with a hole in it', () => store({ getItem: () => 'NaN' })],
  ])('and with a store that cannot count it stays: %s', (_, open) => {
    const s = _ === 'none at all' ? open : ((one: Storage) => () => one)((open as () => Storage)())
    expect(run(s as () => Storage)).toEqual([false, false, false, false, false])
    expect(() => failedStarts(s as () => Storage).forget()).not.toThrow()
  })
})
