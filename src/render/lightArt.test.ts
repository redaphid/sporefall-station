// One crate off the ship instead of a thousand. If the crate is not on the pad, or
// comes down broken, the thousand are still there, and nobody at the menu knows.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { writeLightPack } from './lightPack'
import { emptyManifest } from './theme'

const files = new Map(['a', 'b', 'c'].map((n, i) => [`themes/swampspace-hires/${n}.png`, new Uint8Array(2000).fill(i + 1)]))
const [A, B, C] = files.keys()
const pack = writeLightPack(files)

const fromFile = vi.fn((url: string) => Promise.resolve({ file: url }))
vi.mock('pixi.js', () => ({
  Assets: { load: (url: string) => fromFile(url) },
  ImageSource: class {
    constructor(readonly opts: object) {}
  },
  Texture: class {
    constructor(readonly opts: object) {}
  },
}))

/** A server that sends `bytes` in pieces and then ends, breaks or falls silent. */
const serve = (bytes: Uint8Array, then: 'end' | 'break' | 'silence' = 'end', status = 200) =>
  vi.fn((_url: string, { signal }: { signal: AbortSignal }) => {
    let at = 0
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (at < bytes.length) c.enqueue(bytes.subarray(at, (at += 700)))
        else if (then === 'end') c.close()
        else if (then === 'break') c.error(new Error('connection lost'))
        else return new Promise((_, no) => signal.addEventListener('abort', () => (c.error(signal.reason), no(signal.reason as Error))))
        return undefined
      },
    })
    return Promise.resolve({ ok: status === 200, status, body })
  })

/** Which way each picture came. */
const way = (t: unknown): string => ('file' in (t as object) ? 'file' : 'pack')
const loader = async (name: string | undefined = 'assets/art-1.bin') => (await import('./lightArt')).artSource('/base/', name).load
let warned: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.resetModules()
  fromFile.mockClear()
  warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  // A decoder that knows a broken picture when it sees one.
  vi.stubGlobal('createImageBitmap', async (b: Blob) => {
    const ink = new Uint8Array(await b.arrayBuffer())
    if (ink.some((v) => v !== ink[0])) throw new Error('The source image could not be decoded.')
    return { ink: ink[0], bytes: ink.length }
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the art loader', () => {
  it('one download for all of it, and no file is asked for', async () => {
    const fetch = serve(pack)
    vi.stubGlobal('fetch', fetch)
    const load = await loader()
    const got = await Promise.all([A, B, C, B].map(load))
    expect(got.map(way)).toEqual(['pack', 'pack', 'pack', 'pack'])
    expect(got[3], 'one picture, one texture').toBe(got[1])
    expect(got.map((t) => (t as unknown as { opts: { source: { opts: { resource: { ink: number } } } } }).opts.source.opts.resource.ink)).toEqual([1, 2, 3, 2])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][0]).toBe('/base/assets/art-1.bin')
    expect(fromFile).not.toHaveBeenCalled()
    expect(warned).not.toHaveBeenCalled()
  })

  it('made the way pixi makes one of a file, so it looks the same on the screen', async () => {
    vi.stubGlobal('fetch', serve(pack))
    const t = (await (await loader())(A)) as unknown as { opts: { source: { opts: object } } }
    expect(t.opts.source.opts).toMatchObject({ alphaMode: 'premultiply-alpha-on-upload' })
  })

  it('says when a picture is in, so that nobody queues behind one that is not', async () => {
    let more: () => void = () => {}
    let at = 0
    const body = new ReadableStream<Uint8Array>({
      async pull(c) {
        if (at > 0) await new Promise<void>((go) => (more = go))
        c.enqueue(pack.subarray(at, (at = at ? pack.length : pack.length - 100)))
        if (at === pack.length) c.close()
      },
    })
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, status: 200, body })))
    const art = (await import('./lightArt')).artSource('/', 'p')
    const heard: string[] = []
    for (const p of [C, A, 'themes/mine/x.png']) void art.arrived?.(p).then(() => heard.push(p))
    await new Promise((r) => setTimeout(r, 5))
    expect(heard).toEqual([A, 'themes/mine/x.png'])
    more()
    await new Promise((r) => setTimeout(r, 5))
    expect(heard).toEqual([A, 'themes/mine/x.png', C])
    // Files are not waited for: each is a download of its own.
    expect((await import('./lightArt')).artSource('/', undefined).arrived).toBeUndefined()
  })

  it('back to the default theme from another: nothing is fetched or decoded twice', async () => {
    const fetch = serve(pack)
    vi.stubGlobal('fetch', fetch)
    const { artSource } = await import('./lightArt')
    const once = await artSource('/', 'p').load(A)
    expect(way(await artSource('/', undefined).load('themes/settlement/x.png'))).toBe('file')
    expect(await artSource('/', 'p').load(A)).toBe(once)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('a picture the pack does not hold comes from its file, with the site’s base', async () => {
    vi.stubGlobal('fetch', serve(pack))
    const load = await loader()
    expect(await load('themes/swampspace-hires/mine.png')).toEqual({ file: '/base/themes/swampspace-hires/mine.png' })
    expect(way(await load(A))).toBe('pack')
  })

  it.each<[string, () => unknown]>([
    ['is not there', () => serve(new TextEncoder().encode('<!doctype html>'), 'end', 404)],
    ['is the site’s own page, as a missing file is', () => serve(new TextEncoder().encode('<!doctype html>'.repeat(500)))],
    ['cannot be reached', () => vi.fn(() => Promise.reject(new TypeError('Failed to fetch')))],
    ['has no body', () => vi.fn(() => Promise.resolve({ ok: true, status: 200, body: null }))],
  ])('the pack %s: every picture from its file, one warning', async (_what, server) => {
    vi.stubGlobal('fetch', server())
    const load = await loader()
    expect((await Promise.all([A, B, C].map(load))).map(way)).toEqual(['file', 'file', 'file'])
    expect(warned).toHaveBeenCalledTimes(1)
  })

  it('cut off half way: what came is used, the rest are files', async () => {
    for (const then of ['end', 'break'] as const) {
      vi.resetModules()
      vi.stubGlobal('fetch', serve(pack.subarray(0, pack.length - 2500), then))
      const load = await loader()
      expect((await Promise.all([A, B, C].map(load))).map(way), then).toEqual(['pack', 'file', 'file'])
    }
  })

  it('falls silent: given up after a while, and never sooner', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', serve(pack.subarray(0, pack.length - 2500), 'silence'))
    const { PATIENCE_MS } = await import('./lightArt')
    // Nobody looks at a loading line that does not move for longer than this.
    expect(PATIENCE_MS).toBeLessThanOrEqual(10_000)
    const load = await loader()
    const got: string[] = []
    const all = Promise.all([A, C].map(async (p) => got.push(way(await load(p)))))
    await vi.advanceTimersByTimeAsync(PATIENCE_MS - 100)
    expect(got).toEqual(['pack'])
    await vi.advanceTimersByTimeAsync(200)
    await all
    expect(got).toEqual(['pack', 'file'])
  })

  it('slow is not silent: a trickle is waited for, however long it takes', async () => {
    vi.useFakeTimers()
    const { PATIENCE_MS } = await import('./lightArt')
    let at = 0
    const body = new ReadableStream<Uint8Array>({
      async pull(c) {
        await new Promise((r) => setTimeout(r, PATIENCE_MS * 0.9))
        if (at >= pack.length) c.close()
        else c.enqueue(pack.subarray(at, (at += 500)))
      },
    })
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, status: 200, body })))
    const load = await loader()
    const all = Promise.all([A, B, C].map(load))
    await vi.advanceTimersByTimeAsync(PATIENCE_MS * 0.9 * (Math.ceil(pack.length / 500) + 1) + 10) // every piece, and the end
    expect((await all).map(way)).toEqual(['pack', 'pack', 'pack'])
    expect(warned).not.toHaveBeenCalled()
    expect(vi.getTimerCount(), 'no clock left running behind it').toBe(0)
  })

  it('no answer at all to the first word: files', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn((_: string, { signal }: { signal: AbortSignal }) => new Promise((_ok, no) => signal.addEventListener('abort', () => no(signal.reason as Error)))))
    const { PATIENCE_MS } = await import('./lightArt')
    const all = Promise.all([A, B].map(await loader()))
    await vi.advanceTimersByTimeAsync(PATIENCE_MS + 100)
    expect((await all).map(way)).toEqual(['file', 'file'])
  })

  it('one picture damaged on the way: that one from its file, the others as they are', async () => {
    const torn = pack.slice()
    torn[torn.length - 3000] ^= 255 // in the middle of b
    vi.stubGlobal('fetch', serve(torn))
    const load = await loader()
    expect((await Promise.all([A, B, C].map(load))).map(way)).toEqual(['pack', 'file', 'pack'])
    expect(warned).toHaveBeenCalledTimes(1)
  })

  it('a file that is gone too is the loader’s business, as it always was', async () => {
    vi.stubGlobal('fetch', serve(pack))
    fromFile.mockRejectedValueOnce(new Error('404'))
    await expect((await loader())('themes/swampspace-hires/gone.png')).rejects.toThrow('404')
  })

  it('no pack: files, and nothing else is asked for', async () => {
    const fetch = serve(pack)
    vi.stubGlobal('fetch', fetch)
    expect(way(await (await import('./lightArt')).artSource('/', undefined).load(A))).toBe('file')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('two themes, two packs: each opened once, when its theme is worn', async () => {
    const other = writeLightPack(new Map([[A, new Uint8Array(500).fill(9)]]))
    const fetch = vi.fn((url: string, o: { signal: AbortSignal }) => serve(url === '/one' ? pack : other)(url, o))
    vi.stubGlobal('fetch', fetch)
    const { artSource } = await import('./lightArt')
    const ink = async (name: string, path: string): Promise<unknown> =>
      ((await artSource('/', name).load(path)) as unknown as { opts?: { source: { opts: { resource: { ink: number } } } } }).opts?.source.opts.resource.ink
    expect(await ink('one', A)).toBe(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(await ink('two', A), 'its own picture, not the first pack’s').toBe(9)
    expect(await ink('two', B), 'not in it: the file').toBeUndefined()
    expect(await ink('one', B)).toBe(2)
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/one', '/two'])
  })

  it('a browser that cannot decode off a blob: files', async () => {
    const fetch = serve(pack)
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('createImageBitmap', undefined)
    expect(way(await (await loader())(A))).toBe('file')
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('which pack', () => {
  const packs = { hires: 'assets/art-h.bin', base: 'assets/art-b.bin' }
  const chain = (...ids: string[]) => ids.map((id) => ({ id, dir: `themes/${id}/`, manifest: emptyManifest() }))
  it.each<[string, string[], string | undefined]>([
    ['the default theme: its own', ['hires', 'base'], packs.hires],
    ['the plain one: its own', ['base'], packs.base],
    ['a few sprites of your own: that of the theme behind them', ['mine', 'hires', 'base'], packs.hires],
    ['the default theme would not load: the one that did', ['mine', 'base'], packs.base],
    ['a theme nobody packed', ['mine'], undefined],
    ['no theme at all', [], undefined],
  ])('%s', async (_what, ids, want) => expect((await import('./lightArt')).packFor(chain(...ids), packs)).toBe(want))
  it('none in a build that made none, as this one', async () => expect((await import('./lightArt')).packFor(chain('hires', 'base'))).toBeUndefined())
})

describe('a pack that went bad in the offline copy', () => {
  const NAME = 'assets/art-1.bin'
  const URL_ = 'http://localhost:3000/assets/art-1.bin'
  const mended = vi.fn<(url: string) => Promise<boolean>>(() => Promise.resolve(true))
  const source = async (bytes: Uint8Array) => {
    vi.doMock('./lightMend', () => ({ mendKept: mended }))
    vi.stubGlobal('location', { href: 'http://localhost:3000/?seed=3' })
    vi.stubGlobal('fetch', serve(bytes))
    return (await import('./lightArt')).artSource('/', NAME)
  }
  beforeEach(() => mended.mockClear())
  afterEach(() => vi.doUnmock('./lightMend'))

  it('is looked at again when it was cut off, by the address it was kept under', async () => {
    const art = await source(pack.subarray(0, 900))
    await Promise.all([A, B, C].map(art.load))
    expect(await art.mend!()).toBe(true)
    expect(mended.mock.calls).toEqual([[URL_]])
    // The page has the files by now: once is enough.
    expect(await art.mend!()).toBe(false)
    expect(mended).toHaveBeenCalledTimes(1)
  })
  it('and when one picture in it would not open', async () => {
    const torn = pack.slice()
    torn[torn.length - 3000] ^= 255
    const art = await source(torn)
    await Promise.all([A, B, C].map(art.load))
    expect(await art.mend!()).toBe(true)
  })
  it('a good one is left alone, and so is one that lacks a picture', async () => {
    const art = await source(pack)
    await Promise.all([A, 'themes/mine/x.png'].map(art.load))
    expect(await art.mend!()).toBe(false)
    expect(mended).not.toHaveBeenCalled()
  })
})
