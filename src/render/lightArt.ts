// The page's side of the light pack (lightPack.ts): one download instead of a
// thousand, and the original file for anything it cannot give.

import { Assets, ImageSource, Texture } from 'pixi.js'
import { mendKept } from './lightMend'
import { readLightPack, type LightPack } from './lightPack'
import type { ThemeChain } from './theme'

type Packs = Readonly<Record<string, string>>
declare const __LIGHT_ART__: Packs | undefined

/** Where this build put each theme's pack (scripts/light-art.ts). Empty in development,
 * in tests, and in any build that made none. A pack's name is its hash, so a copy kept
 * from another build is never mistaken for this one's. */
const PACKS: Packs = typeof __LIGHT_ART__ === 'object' ? __LIGHT_ART__ : {}

/** The pack to try first for the art of `chain`: the theme's own, or else that of the
 * theme behind it. */
export const packFor = (chain: ThemeChain, packs = PACKS): string | undefined =>
  chain.map((t) => packs[t.id]).find((name) => name !== undefined)

/** Nothing for this long, and the pack is given up: the files may still come. */
export const PATIENCE_MS = 8000

const openPack = (url: string, failed: () => void): LightPack => {
  const giveUp = new AbortController()
  let clock: ReturnType<typeof setTimeout> | undefined
  const patience = async <T>(work: Promise<T>): Promise<T> => {
    clearTimeout(clock)
    clock = setTimeout(() => giveUp.abort(new Error('the light pack stopped coming')), PATIENCE_MS)
    try {
      return await work
    } finally {
      clearTimeout(clock)
    }
  }
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  const next = async (): Promise<Uint8Array | undefined> => {
    if (!reader) {
      const res = await patience(fetch(url, { signal: giveUp.signal }))
      if (!res.body) throw new Error(`HTTP ${res.status}, and nothing in it`)
      reader = res.body.getReader()
    }
    return (await patience(reader.read())).value
  }
  return readLightPack(next, (why) => {
    console.warn('[theme] no light pack, loading the art files one by one', why)
    giveUp.abort()
    failed()
  })
}

/** Art by its path under the site ("themes/<id>/<file>.png"). */
export interface ArtSource {
  load(path: string): Promise<Texture>
  /** Settles once `load` has nothing left to wait for but a download of its own.
   * Whoever loads a few files at a time waits here first, and holds nobody up. */
  arrived?(path: string): Promise<unknown>
  /** For when all is loaded: replaces a damaged pack in the offline copy. True if it did. */
  mend?(): Promise<boolean>
}

interface OpenPack {
  from: LightPack
  /** A texture per file for the life of the page, as pixi's own cache keeps them. */
  drawn: Map<string, Promise<Texture | undefined>>
  damaged: boolean
}
const open = new Map<string, OpenPack>()
const opened = (url: string): OpenPack => {
  const it = open.get(url) ?? { from: openPack(url, () => (it.damaged = true)), drawn: new Map(), damaged: false }
  open.set(url, it)
  return it
}

/** `name`: the pack to try first. Without one, every picture is its file. */
export const artSource = (base: string, name: string | undefined): ArtSource => {
  const file = (path: string): Promise<Texture> => Assets.load<Texture>(base + path)
  if (!name || typeof createImageBitmap !== 'function') return { load: file }
  const pack = opened(base + name)
  const { from, drawn } = pack
  const draw = async (path: string): Promise<Texture | undefined> => {
    const png = await from.get(path)
    if (!png) return undefined
    try {
      // Just as pixi makes one of a file (assets/loader/parsers/textures/loadTextures).
      const resource = await createImageBitmap(new Blob([png], { type: 'image/png' }))
      return new Texture({ source: new ImageSource({ resource, alphaMode: 'premultiply-alpha-on-upload', label: path }), label: path })
    } catch (err) {
      console.warn(`[theme] ${path} is damaged in the light pack, loading the file`, err)
      pack.damaged = true
      return undefined
    }
  }
  return {
    arrived: from.arrived,
    async load(path) {
      if (!drawn.has(path)) drawn.set(path, draw(path))
      return (await drawn.get(path)) ?? file(path)
    },
    async mend() {
      if (!pack.damaged) return false
      pack.damaged = false // once a page is enough
      return mendKept(new URL(base + name, location.href).href)
    },
  }
}
