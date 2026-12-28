// The crate in the hold is the one you eat from when the ship stops coming. If the
// damp got into it, it is changed at the next landing, and not opened before.
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HASH_CHARS, mendKept } from './lightMend'

const GOOD = new Uint8Array(5000).map((_, i) => i * 7)
const URL_ = `https://sporefall.example/assets/art-${createHash('sha256').update(GOOD).digest('hex').slice(0, HASH_CHARS)}.bin`
const damp = GOOD.slice()
damp[3000] ^= 1

/** The browser's caches, by name, each a map from address to bytes. */
let hold: Map<string, Map<string, Response>>
const inHold = async (cache: string): Promise<Uint8Array> => new Uint8Array(await hold.get(cache)!.get(URL_)!.clone().arrayBuffer())
const keep = (cache: string, bytes: Uint8Array<ArrayBuffer>): void => void hold.set(cache, new Map([[URL_, new Response(bytes)]]))
const ship = vi.fn<(url: string, how?: RequestInit) => Promise<Response>>(() => Promise.resolve(new Response(GOOD)))

beforeEach(() => {
  hold = new Map([['images', new Map()]])
  ship.mockReset().mockImplementation(() => Promise.resolve(new Response(GOOD)))
  vi.stubGlobal('fetch', ship)
  vi.stubGlobal('caches', {
    keys: () => Promise.resolve([...hold.keys()]),
    open: (name: string) =>
      Promise.resolve({
        match: (url: string) => Promise.resolve(hold.get(name)!.get(url)?.clone()),
        put: (url: string, res: Response) => Promise.resolve(void hold.get(name)!.set(url, res)),
      }),
  })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a damaged pack in the offline copy', () => {
  it('one byte wrong: a whole one takes its place, past the worker and past the browser’s own cache', async () => {
    keep('workbox-precache-v2', damp)
    expect(await mendKept(URL_)).toBe(true)
    expect(await inHold('workbox-precache-v2')).toEqual(GOOD)
    // The plain address would be answered by the service worker, with the bad copy.
    expect(ship.mock.calls).toEqual([[`${URL_}?again`, { cache: 'no-store' }]])
  })
  it('cut off, or empty: the same', async () => {
    for (const bytes of [GOOD.slice(0, 100), new Uint8Array(0)]) {
      keep('workbox-precache-v2', bytes)
      expect(await mendKept(URL_)).toBe(true)
      expect(await inHold('workbox-precache-v2')).toEqual(GOOD)
    }
  })
  it('a good copy is not fetched again: what failed was the page’s own download', async () => {
    keep('workbox-precache-v2', GOOD)
    expect(await mendKept(URL_)).toBe(false)
    expect(ship).not.toHaveBeenCalled()
  })
  it('none kept, as in a first visit: nothing is fetched, and nothing put where the worker does not look', async () => {
    expect(await mendKept(URL_)).toBe(false)
    expect(ship).not.toHaveBeenCalled()
    expect(hold.get('images')!.size).toBe(0)
  })

  it.each<[string, () => Promise<Response>]>([
    ['no network', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the site no longer has it', () => Promise.resolve(new Response('not here', { status: 404 }))],
    ['the site’s own page in its place', () => Promise.resolve(new Response('<!doctype html>'))],
    ['the new one is damaged too', () => Promise.resolve(new Response(damp))],
    ['the right bytes, and the server says it failed', () => Promise.resolve(new Response(GOOD, { status: 500 }))],
  ])('%s: the old copy stays, half the art is better than none', async (_what, answer) => {
    keep('workbox-precache-v2', damp)
    ship.mockImplementation(answer)
    expect(await mendKept(URL_)).toBe(false)
    expect(await inHold('workbox-precache-v2')).toEqual(damp)
  })

  it('a browser without caches, or that will not open them: no complaint', async () => {
    vi.stubGlobal('caches', undefined)
    expect(await mendKept(URL_)).toBe(false)
    vi.stubGlobal('caches', { keys: () => Promise.reject(new Error('SecurityError')) })
    expect(await mendKept(URL_)).toBe(false)
  })
})
