// @vitest-environment happy-dom
// The inline script in index.html: what the player gets when the game's own
// script never arrives, or arrives and gets stuck. Runs the shipped text.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bootProgress } from './bootProgress'

const BODY = /<body>([\s\S]*)<\/body>/.exec(readFileSync(join(process.cwd(), 'index.html'), 'utf8'))![1]
const INLINE = /<script>([\s\S]*?)<\/script>/.exec(BODY)?.[1] ?? ''

const text = () => document.querySelector('[data-part="text"]')?.textContent
const retry = () => document.querySelector<HTMLButtonElement>('[data-part="retry"]')
const GONE = 'https://x/assets/index-aaaaaaaa.js'
const offered = (): boolean => retry()?.hidden === false
/** So often it loads itself anew before it troubles anybody. */
const TRIES = 5
const ownScript = (src = GONE): HTMLScriptElement => {
  const s = document.createElement('script')
  Object.defineProperty(s, 'src', { value: src })
  return document.body.appendChild(s)
}
const scriptFails = (src: string): void => void ownScript(src).dispatchEvent(new Event('error'))

let reload: ReturnType<typeof vi.fn>
let fetched: [string, RequestInit | undefined][]
let answer: (url: string) => Promise<Response>
let unregister: ReturnType<typeof vi.fn>
let deleted: string[]
let controller: object | null
let onLine: boolean
let stoppedBeforeReload: boolean
let page: AbortController
/** The place of this page in the tab's history. It outlives a reload. */
let entry: { state: Record<string, unknown> | null; replaceState(state: unknown, title: string, url?: string): void }

const parts = window as unknown as { __bootAnew(giveUp: () => void): Promise<void>; __bootAllIn(): void; Capacitor?: unknown }

/** The page, opened: what is in index.html, and its own script. */
const open = (): void => {
  page?.abort()
  document.body.innerHTML = BODY.replace(/<script[\s\S]*?<\/script>/g, '')
  page = new AbortController()
  const listen = window.addEventListener.bind(window)
  new Function('addEventListener', 'fetch', 'location', 'navigator', 'caches', 'stop', 'history', INLINE)(
    (type: string, f: EventListener) => listen(type, f, { capture: true, signal: page.signal }),
    (url: string, init?: RequestInit) => (fetched.push([url, init]), answer(url)),
    { reload, origin: 'https://x' },
    { get onLine() { return onLine }, serviceWorker: { get controller() { return controller }, getRegistrations: () => Promise.resolve([{ unregister }]) } },
    { keys: () => Promise.resolve(['workbox-precache-v2-x', 'sporefall-art-on-demand']), delete: (k: string) => (deleted.push(k), Promise.resolve(true)) },
    () => (stoppedBeforeReload = reload.mock.calls.length === 0),
    entry,
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  reload = vi.fn()
  unregister = vi.fn(() => Promise.resolve(true))
  fetched = []
  deleted = []
  controller = {}
  onLine = true
  stoppedBeforeReload = false
  answer = (url) =>
    Promise.resolve(new Response(url.endsWith('index-aaaaaaaa.js') ? 'import("./lib-bbbbbbbb.js");["assets/lib-bbbbbbbb.js"]' : 'import"./index-aaaaaaaa.js"'))
  entry = { state: null, replaceState: (state) => void (entry.state = structuredClone(state) as typeof entry.state) }
  delete parts.Capacitor
  open()
})
afterEach(() => {
  page.abort()
  vi.useRealTimers()
})

describe('the script never runs', () => {
  it('a missing script: the page loads anew by itself, once, and asks nobody anything', async () => {
    scriptFails(GONE)
    await vi.advanceTimersByTimeAsync(1)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(text()).toBe('Updating to the latest build…')
    expect(offered()).toBe(false)
    await vi.advanceTimersByTimeAsync(600_000)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('still missing: it waits a little longer each time, and says what it is doing', async () => {
    const waited: number[] = []
    for (let n = 1; n <= TRIES; n++) {
      open()
      scriptFails(GONE)
      await vi.advanceTimersByTimeAsync(1)
      expect(text()).toBe('Updating to the latest build…')
      let ms = 0
      for (; reload.mock.calls.length < n && ms < 60_000; ms += 500) {
        expect(offered(), `try ${n}, ${ms} ms in: nobody is made to wait`).toBe(true)
        await vi.advanceTimersByTimeAsync(500)
      }
      waited.push(ms / 1000)
    }
    expect(waited).toEqual([0, 2, 4, 8, 16])
    // A deploy took 23 seconds to reach every machine (28 December, asked every 3 seconds).
    expect(waited.reduce((a, b) => a + b)).toBeGreaterThan(23 + 5)
  })

  it('still missing after all of them: it says so and offers a retry, and nothing reloads by itself', async () => {
    entry.state = { bootAnew: TRIES }
    scriptFails(GONE)
    await vi.advanceTimersByTimeAsync(1)
    expect(text()).toBe('The game could not load.')
    expect(offered()).toBe(true)
    await vi.advanceTimersByTimeAsync(600_000)
    expect(reload).not.toHaveBeenCalled()
    retry()!.click()
    await vi.advanceTimersByTimeAsync(1)
    expect(reload, 'by hand as often as they like').toHaveBeenCalledTimes(1)
  })

  it('a thumb need not wait for the next try, and is not followed by a second one', async () => {
    entry.state = { bootAnew: 4 }
    scriptFails(GONE)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(reload).not.toHaveBeenCalled()
    retry()!.click()
    await vi.advanceTimersByTimeAsync(1)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(fetched.map(([u]) => u), 'nothing is known to be bad').toEqual(['/ota/check'])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('the signal goes in the middle of a pause: the word for it at once, and no reload into the dark', async () => {
    entry.state = { bootAnew: 4 }
    scriptFails(GONE)
    await vi.advanceTimersByTimeAsync(3_000)
    answer = () => Promise.reject(new TypeError('Failed to fetch'))
    onLine = false
    window.dispatchEvent(new Event('offline'))
    await vi.advanceTimersByTimeAsync(1)
    expect(text()).toBe('No connection: the game could not load.')
    expect(offered()).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reload).not.toHaveBeenCalled()
  })

  it('the signal goes and the phone does not notice: the card when the pause is over, and no reload', async () => {
    entry.state = { bootAnew: 1 }
    scriptFails(GONE)
    await vi.advanceTimersByTimeAsync(1_000)
    answer = () => Promise.reject(new TypeError('Failed to fetch'))
    await vi.advanceTimersByTimeAsync(1_100)
    expect(text()).toBe('The game could not load.')
    expect(reload).not.toHaveBeenCalled()
  })

  it('no signal from the first: the word for it at once', async () => {
    answer = () => Promise.reject(new TypeError('Failed to fetch'))
    onLine = false
    scriptFails(GONE)
    await vi.advanceTimersByTimeAsync(1)
    expect(text()).toBe('No connection: the game could not load.')
    expect(offered()).toBe(true)
  })

  it('a script that hangs offers a retry within 20 seconds', async () => {
    await vi.advanceTimersByTimeAsync(18_000)
    expect(offered()).toBe(false)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(offered()).toBe(true)
  })

  it('a missing third-party script is not the game failing', () => {
    scriptFails('https://static.example/beacon.js')
    expect(offered()).toBe(false)
  })
})

describe('a part of the game is gone, says the game itself', () => {
  const card = vi.fn()
  const partFails = async (wait = 1): Promise<void> => {
    void parts.__bootAnew(card)
    await vi.advanceTimersByTimeAsync(wait)
  }
  beforeEach(() => card.mockClear())

  it('anew, five times in half a minute, then the card; and after a start that went well it may do it once more', async () => {
    for (let n = 1; n <= TRIES; n++) {
      await partFails(30_000)
      expect(reload).toHaveBeenCalledTimes(n)
      expect(card).not.toHaveBeenCalled()
      open()
    }
    await partFails(30_000)
    expect(reload).toHaveBeenCalledTimes(TRIES)
    expect(card).toHaveBeenCalledTimes(1)
    open()
    parts.__bootAllIn()
    open() // the next deploy, some other day
    await partFails()
    expect(reload, 'and at once').toHaveBeenCalledTimes(TRIES + 1)
    expect(card).toHaveBeenCalledTimes(1)
  })

  it('a page that tried once under the version before this one has tried once', async () => {
    entry.state = { bootAnew: true }
    await partFails(1_900)
    expect(reload).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(entry.state.bootAnew).toBe(2)
  })

  it('leaves alone whatever else is written on that place in the history, and the address', async () => {
    const written = vi.spyOn(entry, 'replaceState')
    entry.state = { someone: 'else' }
    await partFails()
    expect(entry.state).toEqual({ someone: 'else', bootAnew: 1 })
    parts.__bootAllIn()
    expect(entry.state.someone).toBe('else')
    expect(entry.state.bootAnew).toBeUndefined()
    for (const call of written.mock.calls) expect(call[2]).toBeUndefined()
  })

  it('writes nothing when a start goes well from the first', () => {
    const written = vi.spyOn(entry, 'replaceState')
    parts.__bootAllIn()
    expect(written).not.toHaveBeenCalled()
  })

  it('once everything is in there may be a run, or friends who wait: the card, and never a reload', async () => {
    parts.__bootAllIn()
    await partFails(60_000)
    expect(card).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
    expect(fetched, 'it does not even ask').toEqual([])
  })

  describe('the page comes out of an offline copy', () => {
    const second = async (src = GONE): Promise<void> => {
      ownScript(src)
      entry.state = { bootAnew: 1 }
      await partFails(2_001)
    }

    it('and is no better anew: the copy is broken, so the second try drops it and asks the site', async () => {
      await second()
      expect(deleted, 'only the app shell, not the art').toEqual(['workbox-precache-v2-x'])
      expect(unregister).toHaveBeenCalledTimes(1)
      expect(reload).toHaveBeenCalledTimes(1)
      expect(card).not.toHaveBeenCalled()
    })

    it('no copy serves this page: there is none to drop, and nothing to fetch twice', async () => {
      controller = null
      await second()
      expect(deleted).toEqual([])
      expect(unregister).not.toHaveBeenCalled()
      expect(fetched.map(([u]) => u)).toEqual(['/ota/check', '/ota/check'])
      expect(reload).toHaveBeenCalledTimes(1)
    })

    it('a beta leaves the live game’s copy alone', async () => {
      await second('https://x/betas/pr-1/assets/index-aaaaaaaa.js')
      expect(deleted).toEqual([])
      expect(unregister).not.toHaveBeenCalled()
      expect(reload).toHaveBeenCalledTimes(1)
    })

    it('OFFLINE: the only copy there is stays, broken or not', async () => {
      answer = () => Promise.reject(new TypeError('Failed to fetch'))
      await second()
      expect(deleted).toEqual([])
      expect(card).toHaveBeenCalledTimes(1)
    })
  })

  it('two parts gone at the same moment are one try, not a try and a card', async () => {
    scriptFails(GONE)
    scriptFails('https://x/assets/other-cccccccc.js')
    await vi.advanceTimersByTimeAsync(1)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(offered()).toBe(false)
  })

  it('OFFLINE: the card at once, for the browser has nothing better to show', async () => {
    answer = () => Promise.reject(new TypeError('Failed to fetch'))
    await partFails(0)
    expect(card).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
    expect(entry.state, 'and the one try is still to be had').toBeNull()
  })

  it('a site that is down, or does not answer within four seconds: the card', async () => {
    answer = () => Promise.resolve(new Response('', { status: 503 }))
    await partFails()
    expect(card).toHaveBeenCalledTimes(1)
    open()
    answer = () => new Promise(() => {})
    await partFails(3_900)
    expect(card).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(card).toHaveBeenCalledTimes(2)
    expect(reload).not.toHaveBeenCalled()
  })

  it('asks the site past every cache, and leaves the offline copy and the worker as they are', async () => {
    ownScript()
    await partFails()
    expect(fetched).toEqual([['/ota/check', { cache: 'no-store' }]])
    expect(deleted).toEqual([])
    expect(unregister).not.toHaveBeenCalled()
    expect(stoppedBeforeReload).toBe(true)
  })

  it('the app from the store has all its parts in the box: the card at once', async () => {
    parts.Capacitor = { isNativePlatform: () => true }
    await partFails(0)
    expect(card).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
    expect(fetched).toEqual([])
    open()
    parts.Capacitor = { isNativePlatform: () => false } // the same thing in a browser
    await partFails()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('a browser that lets nothing be written down, or forgets it: the card, never a loop', async () => {
    entry.replaceState = () => { throw new DOMException('no', 'SecurityError') }
    await partFails()
    expect(card).toHaveBeenCalledTimes(1)
    open()
    entry.replaceState = () => {}
    await partFails()
    expect(card).toHaveBeenCalledTimes(2)
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('the script runs and gets stuck', () => {
  it('counts from the last sign of progress, and takes the offer back when it moves', async () => {
    const line = bootProgress(document)
    for (let n = 1; n <= 10; n++) {
      line.files(n, 99)
      await vi.advanceTimersByTimeAsync(15_000)
      expect(offered(), `file ${n}, slow but moving`).toBe(false)
    }
    await vi.advanceTimersByTimeAsync(8_000)
    expect(offered()).toBe(true)
    expect(text(), 'the count stays readable').toBe('Loading 10 of 99')
    line.files(11, 99)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(offered()).toBe(false)
  })

  it('goes with the line: nothing left behind once the game is up', async () => {
    bootProgress(document).done()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(retry()).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('Try again', () => {
  const press = async (): Promise<void> => {
    fetched = []
    retry()!.click()
    await vi.advanceTimersByTimeAsync(1)
  }
  /** It has loaded itself anew as often as it may, and that was no help. */
  const failsAgain = async (src = GONE): Promise<void> => {
    entry.state = { bootAnew: TRIES }
    scriptFails(src)
    await vi.advanceTimersByTimeAsync(0)
  }

  it('after a missing script: refetches every script the game names past the cache, drops the offline copy, reloads once', async () => {
    await failsAgain()
    await press()
    const past = fetched.filter(([, i]) => i?.cache === 'reload').map(([u]) => u)
    expect(past.sort()).toEqual(['https://x/assets/index-aaaaaaaa.js', 'https://x/assets/lib-bbbbbbbb.js'])
    expect(unregister).toHaveBeenCalledTimes(1)
    expect(deleted, 'only the app shell, not the art').toEqual(['workbox-precache-v2-x'])
    expect(reload).toHaveBeenCalledTimes(1)
    retry()!.click()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('OFFLINE: never throws away the only copy the player has', async () => {
    answer = () => Promise.reject(new TypeError('Failed to fetch'))
    await failsAgain()
    await press()
    expect(unregister).not.toHaveBeenCalled()
    expect(deleted).toEqual([])
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('when merely slow: keeps the offline copy', async () => {
    await vi.advanceTimersByTimeAsync(21_000)
    await press()
    expect(unregister).not.toHaveBeenCalled()
    expect(fetched, 'nothing is known to be bad, so no refetch').toEqual([])
    expect(stoppedBeforeReload, 'hung requests are cancelled first').toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('no worker serves this page: refetches at once and leaves the first install alone', async () => {
    controller = null
    await failsAgain()
    await press()
    expect(unregister).not.toHaveBeenCalled()
    expect(deleted).toEqual([])
    expect(fetched).toHaveLength(2)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('a beta page never touches the live game\'s offline copy', async () => {
    await failsAgain('https://x/betas/pr-1/assets/index-aaaaaaaa.js')
    await press()
    expect(unregister).not.toHaveBeenCalled()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('reloads within 10 seconds even if every request hangs', async () => {
    answer = () => new Promise(() => {})
    await failsAgain()
    await press()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
