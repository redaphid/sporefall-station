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
const offered = (): boolean => retry()?.hidden === false
const scriptFails = (src: string): void => {
  const s = document.createElement('script')
  Object.defineProperty(s, 'src', { value: src })
  document.body.appendChild(s)
  s.dispatchEvent(new Event('error'))
}

let reload: ReturnType<typeof vi.fn>
let fetched: [string, RequestInit | undefined][]
let answer: (url: string) => Promise<Response>
let unregister: ReturnType<typeof vi.fn>
let deleted: string[]
let controller: object | null
let stoppedBeforeReload: boolean
let page: AbortController

beforeEach(() => {
  vi.useFakeTimers()
  document.body.innerHTML = BODY.replace(/<script[\s\S]*?<\/script>/g, '')
  page = new AbortController()
  reload = vi.fn()
  unregister = vi.fn(() => Promise.resolve(true))
  fetched = []
  deleted = []
  controller = {}
  stoppedBeforeReload = false
  answer = (url) =>
    Promise.resolve(new Response(url.endsWith('index-aaaaaaaa.js') ? 'import("./lib-bbbbbbbb.js");["assets/lib-bbbbbbbb.js"]' : 'import"./index-aaaaaaaa.js"'))
  const listen = window.addEventListener.bind(window)
  new Function('addEventListener', 'fetch', 'location', 'navigator', 'caches', 'stop', INLINE)(
    (type: string, f: EventListener) => listen(type, f, { capture: true, signal: page.signal }),
    (url: string, init?: RequestInit) => (fetched.push([url, init]), answer(url)),
    { reload, origin: 'https://x' },
    { serviceWorker: { get controller() { return controller }, getRegistrations: () => Promise.resolve([{ unregister }]) } },
    { keys: () => Promise.resolve(['workbox-precache-v2-x', 'sporefall-art-on-demand']), delete: (k: string) => (deleted.push(k), Promise.resolve(true)) },
    () => (stoppedBeforeReload = reload.mock.calls.length === 0),
  )
})
afterEach(() => {
  page.abort()
  vi.useRealTimers()
})

describe('the script never runs', () => {
  it('a missing script says so at once and offers a retry; nothing reloads by itself', async () => {
    scriptFails('https://x/assets/index-aaaaaaaa.js')
    expect(text()).toBe('The game could not load.')
    expect(offered()).toBe(true)
    await vi.advanceTimersByTimeAsync(600_000)
    expect(reload).not.toHaveBeenCalled()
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
    retry()!.click()
    await vi.advanceTimersByTimeAsync(1)
  }

  it('after a missing script: refetches every script the game names past the cache, drops the offline copy, reloads once', async () => {
    scriptFails('https://x/assets/index-aaaaaaaa.js')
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
    scriptFails('https://x/assets/index-aaaaaaaa.js')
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
    scriptFails('https://x/assets/index-aaaaaaaa.js')
    await press()
    expect(unregister).not.toHaveBeenCalled()
    expect(deleted).toEqual([])
    expect(fetched).toHaveLength(2)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('a beta page never touches the live game\'s offline copy', async () => {
    scriptFails('https://x/betas/pr-1/assets/index-aaaaaaaa.js')
    await press()
    expect(unregister).not.toHaveBeenCalled()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('reloads within 10 seconds even if every request hangs', async () => {
    answer = () => new Promise(() => {})
    scriptFails('https://x/assets/index-aaaaaaaa.js')
    await press()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
