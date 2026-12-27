// Loading a theme's art: the progress the boot line shows, and how many files are
// in flight at once. pixi's file loader is replaced so each test decides when a
// file arrives, or that it never loads; everything else is the real loader over
// the real shipped manifests.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Capacitor } from '@capacitor/core'
import { Assets, Texture, type Renderer } from 'pixi.js'
import { BASE_THEME_ID, DEFAULT_THEME_ID, emptyManifest, validateManifest, type LoadedTheme, type ThemeChain } from './theme'
import { artSource, packFor } from './lightArt'
import { ART_FILES_AT_ONCE, LIGHT_PICTURES_AT_ONCE, loadSpriteTextures } from './themeLoader'

vi.mock('./lightArt', { spy: true })

const load = (id: string): LoadedTheme => ({
  id,
  dir: `themes/${id}/`,
  manifest: validateManifest(JSON.parse(readFileSync(join(process.cwd(), 'public/themes', id, 'manifest.json'), 'utf8'))).manifest,
})
const SHIPPED: ThemeChain = [load(DEFAULT_THEME_ID), load(BASE_THEME_ID)]
const pack = (sprites: Record<string, readonly string[]>): ThemeChain => [
  { id: 'tiny', dir: 'themes/tiny/', manifest: { ...emptyManifest(), sprites } },
]

const renderer = { generateTexture: () => new Texture() } as unknown as Renderer
type Report = [loaded: number, total: number]

/** Files asked for and not yet answered, oldest first. */
let pending: { url: string; ok: () => void; fail: () => void }[]
let asked: string[]
const turn = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  pending = []
  asked = []
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(Assets, 'load').mockImplementation(((url: string) => {
    asked.push(url)
    return new Promise((ok, no) =>
      pending.push({ url, ok: () => ok(new Texture({ source: Texture.EMPTY.source })), fail: () => no(new Error('404')) }),
    )
  }) as unknown as typeof Assets.load)
})
afterEach(() => vi.restoreAllMocks())

const drain = async (settle: (f: (typeof pending)[number]) => void = (f) => f.ok()): Promise<void> => {
  for (let quiet = 0; quiet < 3; ) {
    await turn()
    if (pending.length === 0) quiet++
    else {
      quiet = 0
      for (const f of pending.splice(0)) settle(f)
    }
  }
}

const WALK = {
  'char.player.s-idle': ['i.png'],
  'char.player.s-walk-0': ['w0.png'],
  'char.player.s-walk-1': ['w1.png'],
  'char.player.s-walk-2': ['w2.png'],
}

describe('art loading progress', () => {
  it('knows the whole total from the first report, and counts every file exactly once', async () => {
    const seen: Report[] = []
    const done = loadSpriteTextures(renderer, SHIPPED, (n, of) => seen.push([n, of]))
    const total = seen[0]?.[1]
    expect(seen[0]?.[0]).toBe(0)
    expect(total).toBeGreaterThan(900)
    await drain()
    await done
    expect(new Set(seen.map(([, of]) => of)), 'the total never moves').toEqual(new Set([total]))
    expect(seen.map(([n]) => n)).toEqual(Array.from({ length: total + 1 }, (_, i) => i))
    expect(new Set(asked).size, 'a file shared by two sprites is one file').toBe(total)
    expect(asked.length, 'the shipped pack does share files').toBeGreaterThan(total)
  })

  it('a failed file still counts: the count reaches the total and boot goes on without it', async () => {
    const seen: Report[] = []
    const done = loadSpriteTextures(renderer, pack(WALK), (n, of) => seen.push([n, of]))
    await drain((f) => (f.url.endsWith('w1.png') ? f.fail() : f.ok()))
    const art = await done
    expect(seen.at(-1)).toEqual([4, 4])
    // The clip stops at the gap, as it always has: never frame 0 then frame 2.
    expect(art.chars?.player?.s?.clips?.walk).toHaveLength(1)
  })

  it('every file failing still finishes, with no character art at all', async () => {
    const seen: Report[] = []
    const done = loadSpriteTextures(renderer, SHIPPED, (n, of) => seen.push([n, of]))
    await drain((f) => f.fail())
    expect((await done).chars).toEqual({})
    const [n, of] = seen.at(-1)!
    expect(n).toBe(of)
  })

  it('one very slow file: everything else counts up and the load waits, no half-drawn hero', async () => {
    const seen: Report[] = []
    let settled = false
    const done = loadSpriteTextures(renderer, pack(WALK), (n, of) => seen.push([n, of])).then((a) => ((settled = true), a))
    let slow: (() => void) | undefined
    await drain((f) => (f.url.endsWith('w0.png') ? (slow = f.ok) : f.ok()))
    expect(seen.at(-1)).toEqual([3, 4])
    expect(settled).toBe(false)
    slow!()
    expect((await done).chars?.player?.s?.clips?.walk).toHaveLength(3)
    expect(seen.at(-1)).toEqual([4, 4])
  })

  it('zero files: reports 0 of 0 and finishes', async () => {
    const seen: Report[] = []
    await loadSpriteTextures(renderer, [], (n, of) => seen.push([n, of]))
    expect(seen).toEqual([[0, 0]])
  })

  it('a theme change at runtime loads with nobody listening', async () => {
    const done = loadSpriteTextures(renderer, pack(WALK))
    await drain()
    expect((await done).chars?.player?.s?.clips?.walk).toHaveLength(3)
  })
})

describe('how many files load at once', () => {
  it('fills the link: many at once from the start, capped, and the cap is refilled', async () => {
    const done = loadSpriteTextures(renderer, SHIPPED)
    await turn()
    expect(ART_FILES_AT_ONCE).toBeGreaterThanOrEqual(16)
    expect(pending).toHaveLength(ART_FILES_AT_ONCE)
    pending.shift()!.ok()
    pending.shift()!.fail()
    await turn()
    expect(pending).toHaveLength(ART_FILES_AT_ONCE)
    await drain()
    await done
  })

  it('a picture still on its way in the light pack holds nobody up, and the cap is for those that are in', async () => {
    // One sprite cut from a picture may ask for it before another does.
    const onTheWay: [path: string, go: () => void][] = []
    vi.mocked(artSource).mockReturnValueOnce({
      load: (path) => Assets.load<Texture>(path),
      arrived: (path) => new Promise<void>((go) => onTheWay.push([path, go])),
    })
    const seen: Report[] = []
    const done = loadSpriteTextures(renderer, SHIPPED, (n, of) => seen.push([n, of]))
    await turn()
    const total = seen[0][1]
    expect(new Set(onTheWay.map(([path]) => path)).size, 'every picture is waited for at once').toBe(total)
    expect(pending).toHaveLength(0)
    // The pack has its own order: here the very last ones asked for come first.
    const last = onTheWay.splice(-5)
    for (const [, go] of last) go()
    await turn()
    expect(pending.map((f) => f.url)).toEqual(last.map(([path]) => path))
    for (const [, go] of onTheWay) go()
    await turn()
    expect(pending).toHaveLength(LIGHT_PICTURES_AT_ONCE)
    expect(LIGHT_PICTURES_AT_ONCE, 'and never the whole pack in one breath').toBeLessThan(total / 4)
    await drain()
    await done
    expect(seen.at(-1)).toEqual([total, total])
  })

  it('which pack to try is the theme’s business, except in the phone app, which has the files on the phone', async () => {
    const asksForIt = async (chain: ThemeChain): Promise<string | undefined> => {
      vi.mocked(artSource).mockClear()
      const done = loadSpriteTextures(renderer, chain)
      await drain()
      await done
      return vi.mocked(artSource).mock.calls[0][1]
    }
    const empty: ThemeChain = SHIPPED.map((t) => ({ ...t, manifest: emptyManifest() }))
    vi.mocked(packFor).mockImplementation((chain) => chain[0] && `the pack of ${chain[0].id}`)
    expect(await asksForIt(empty)).toBe(`the pack of ${DEFAULT_THEME_ID}`)
    expect(await asksForIt(empty.slice(1))).toBe(`the pack of ${BASE_THEME_ID}`)
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
    expect(await asksForIt(empty)).toBeUndefined()
  })

  it('a pack is mended when the last picture is in, not while the page still needs the line', async () => {
    const mend = vi.fn(() => Promise.resolve(true))
    vi.mocked(artSource).mockReturnValueOnce({ load: (path) => Assets.load<Texture>(path), mend })
    const done = loadSpriteTextures(renderer, SHIPPED)
    await turn()
    pending.shift()!.ok()
    await turn()
    expect(mend).not.toHaveBeenCalled()
    await drain()
    await done
    expect(mend).toHaveBeenCalledTimes(1)
  })

  it('does not hand files to pixi\'s worker pool, which loads one per CPU core', async () => {
    const parser = Assets.loader.parsers.find((p) => p.id === 'texture')!
    parser.config!.preferWorkers = true
    await loadSpriteTextures(renderer, [])
    expect(parser.config!.preferWorkers).toBe(false)
  })
})
