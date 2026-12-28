// The pilot was told to travel light. Nobody was told to leave the art behind.
//
// The light pack is a second copy of the default art without the ComfyUI recipes.
// These tests hold it to its two promises: every picture in it is the same picture,
// and when it is late, torn or a stranger, it says so and gets out of the way.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { packedThemes, pixels, provePack, themeArt } from '../../scripts/light-art'
import { readLightPack, withoutPaperwork, writeLightPack } from './lightPack'

const enc = new TextEncoder()
const chunk = (kind: string, data: Uint8Array): Buffer => {
  const body = Buffer.concat([Buffer.from(kind, 'latin1'), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}
const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
/** A `w`×`h` picture whose bytes follow `ink`, every row under PNG filter `filter`. */
const png = (w: number, h: number, ink: (i: number) => number, extra: Buffer[] = [], filter = 0, type = 6): Buffer => {
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w)
  head.writeUInt32BE(h, 4)
  head.set([8, type, 0, 0, 0], 8)
  const line = w * (type === 6 ? 4 : 3)
  const raw = Uint8Array.from({ length: h * (line + 1) }, (_, i) => (i % (line + 1) === 0 ? filter : ink(i) & 255))
  return Buffer.concat([SIGNATURE, chunk('IHDR', head), ...extra, chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const recipe = (n = 5000): Buffer => chunk('tEXt', enc.encode(`workflow\0${'{"nodes":[]}'.repeat(n / 12)}`))

/** Hands `bytes` over `size` at a time; after `stop` bytes it ends, or throws. */
const inPieces = (bytes: Uint8Array, size: number, stop = bytes.length, why?: Error) => {
  let at = 0
  return async (): Promise<Uint8Array | undefined> => {
    await Promise.resolve()
    if (at >= stop) {
      if (why) throw why
      return undefined
    }
    const piece = bytes.subarray(at, Math.min(at + size, stop))
    at += size
    return piece
  }
}

describe('leaving the recipe out', () => {
  it('drops the text and copies the picture byte for byte', () => {
    const plain = png(4, 4, (i) => i * 7)
    const heavy = png(4, 4, (i) => i * 7, [recipe(), chunk('iTXt', enc.encode('prompt')), chunk('zTXt', enc.encode('x')), chunk('tIME', new Uint8Array(7))])
    expect(heavy.length).toBeGreaterThan(5000)
    expect(Buffer.from(withoutPaperwork(heavy)).equals(plain)).toBe(true)
    expect(Buffer.from(withoutPaperwork(plain)).equals(plain)).toBe(true)
  })

  it('keeps everything that could change the picture, even what our art never uses', () => {
    const extras = ['gAMA', 'iCCP', 'sRGB', 'cHRM', 'PLTE', 'tRNS', 'eXIf', 'zzZZ'].map((k) => chunk(k, enc.encode(k)))
    const file = png(2, 2, () => 9, [...extras, recipe()])
    expect(Buffer.from(withoutPaperwork(file)).equals(png(2, 2, () => 9, extras))).toBe(true)
  })

  it('reads a file that is a window into a larger buffer', () => {
    const file = png(3, 3, (i) => i, [recipe()])
    const room = Buffer.concat([Buffer.alloc(13, 1), file, Buffer.alloc(9, 2)])
    expect(Buffer.from(withoutPaperwork(room.subarray(13, 13 + file.length))).equals(png(3, 3, (i) => i))).toBe(true)
  })

  it('refuses what is not a whole PNG', () => {
    const file = png(3, 3, (i) => i, [recipe()])
    expect(() => withoutPaperwork(enc.encode('<!doctype html>'))).toThrow('not a PNG')
    expect(() => withoutPaperwork(new Uint8Array(0))).toThrow('not a PNG')
    for (const cut of [8, 11, 20, 40, 3000, file.length - 12, file.length - 1])
      expect(() => withoutPaperwork(file.subarray(0, cut)), `cut at ${cut}`).toThrow('cut off')
  })
})

describe('reading it while it downloads', () => {
  const files = new Map(Array.from({ length: 40 }, (_, i) => [`themes/t/${i}.png`, new Uint8Array(1 + i * 13).fill(i)] as const))
  const pack = writeLightPack(files)
  const same = (a: Uint8Array | undefined, b: Uint8Array | undefined): boolean => !!a && !!b && Buffer.from(a).equals(b)

  it('gives back every file, however it is cut up on the way', async () => {
    for (const size of [1, 7, 11, 12, 13, 1000, pack.length]) {
      const failed = vi.fn()
      const read = readLightPack(inPieces(pack, size), failed)
      for (const [path, file] of files) expect(same(await read.get(path), file), `${path} in pieces of ${size}`).toBe(true)
      expect(failed).not.toHaveBeenCalled()
    }
  })

  it('answers as soon as the bytes are in, and does not wait for the rest', async () => {
    const [first] = files.keys()
    let hold: () => void = () => {}
    const early = pack.length - 2000
    let n = 0
    const read = readLightPack(async () => {
      if (n++ === 0) return pack.subarray(0, early)
      await new Promise<void>((go) => (hold = go))
      return n === 2 ? pack.subarray(early) : undefined
    })
    expect(same(await read.get(first), files.get(first))).toBe(true)
    const last = [...files.keys()].at(-1)!
    let in_ = false
    const late = read.get(last).then((f) => ((in_ = true), f))
    await new Promise((r) => setTimeout(r, 5))
    expect(in_).toBe(false)
    hold()
    expect(same(await late, files.get(last))).toBe(true)
  })

  it('a file it does not hold is known at once: a theme with its own picture is not kept waiting', async () => {
    let n = 0
    const read = readLightPack(() => (n++ === 0 ? Promise.resolve(pack.subarray(0, 4000)) : new Promise(() => {})))
    expect(await read.get('themes/mine/chars/player.png')).toBeUndefined()
  })

  it('two asks for one file are both answered, each with its own copy', async () => {
    const read = readLightPack(inPieces(pack, 100))
    const [a, b] = await Promise.all([read.get('themes/t/9.png'), read.get('themes/t/9.png')])
    expect(same(a, b)).toBe(true)
    a!.fill(0)
    expect(same(await read.get('themes/t/9.png'), files.get('themes/t/9.png'))).toBe(true)
  })

  it.each([0, 5, 11, 12, 300, 1200, 5000, pack.length - 1])('cut off after %i bytes: gives what came, and says no to the rest', async (stop) => {
    for (const why of [undefined, new Error('connection lost')]) {
      const failed = vi.fn()
      const read = readLightPack(inPieces(pack, 100, stop, why), failed)
      let missing = 0
      for (const [path, file] of files) {
        const got = await read.get(path)
        if (got) expect(same(got, file), path).toBe(true)
        else missing++
      }
      expect(missing).toBeGreaterThan(0)
      expect(failed).toHaveBeenCalledTimes(1)
      // Asked again, long after: still no, and still an answer.
      expect(await read.get([...files.keys()].at(-1)!)).toBeUndefined()
    }
  })

  const lies: [string, Uint8Array][] = [
    ['the page a missing file gets', enc.encode('<!doctype html><title>Sporefall Station</title>'.repeat(40))],
    ['nothing', new Uint8Array(0)],
    ['a later format', Uint8Array.from(pack, (b, i) => (i === 7 ? 50 : b))],
    ['an index four gigabytes long', Uint8Array.from(pack, (b, i) => (i >= 8 && i < 12 ? 255 : b))],
    ['an index that is not JSON', Uint8Array.from(pack, (b, i) => (i === 12 ? 0 : b))],
    ...['{}', '[1]', '[["a"]]', '[["a",-4]]', '[["a",0]]', '[["a",1.5]]', '[[4,4]]', '[["a","4"]]', 'null'].map((json): [string, Uint8Array] => {
      const head = Buffer.from(pack.subarray(0, 12))
      head.writeUInt32BE(json.length, 8)
      return [`the index ${json}`, Buffer.concat([head, enc.encode(json), Buffer.alloc(50)])]
    }),
  ]
  it.each(lies)('%s: no to everything, once, without a throw', async (_what, bytes) => {
    const failed = vi.fn()
    const read = readLightPack(inPieces(bytes, 64), failed)
    expect(await read.get('themes/t/3.png')).toBeUndefined()
    expect(await read.get('a')).toBeUndefined()
    expect(failed).toHaveBeenCalledTimes(1)
  })

  it('a stream that is not a pack is known for one at once, even if it never ends', async () => {
    const [, giant] = lies.find(([what]) => what.includes('gigabytes'))!
    let n = 0
    const read = readLightPack(() => (n++ === 0 ? Promise.resolve(giant) : new Promise(() => {})))
    expect(await read.get('themes/t/3.png')).toBeUndefined()
  })

  it('more bytes than the index speaks of change nothing', async () => {
    const read = readLightPack(inPieces(Buffer.concat([pack, Buffer.alloc(900, 7)]), 333))
    for (const [path, file] of files) expect(same(await read.get(path), file)).toBe(true)
  })

  it('an empty pack is a pack', async () => {
    const failed = vi.fn()
    expect(await readLightPack(inPieces(writeLightPack(new Map()), 5), failed).get('x')).toBeUndefined()
    expect(failed).not.toHaveBeenCalled()
  })
})

describe('the proof the build runs', () => {
  it('sees one wrong value in one pixel, and one file missing', async () => {
    const files = new Map([['a.png', png(5, 5, (i) => i * 3, [recipe()])], ['b.png', png(5, 5, (i) => i * 5)]])
    const light = (m: ReadonlyMap<string, Uint8Array>): Uint8Array => writeLightPack(new Map([...m].map(([p, f]) => [p, withoutPaperwork(f)])))
    await expect(provePack(light(files), files)).resolves.toBeUndefined()
    const off = png(5, 5, (i) => i * 5 + (i === 77 ? 1 : 0))
    await expect(provePack(light(new Map([...files, ['b.png', off]])), files)).rejects.toThrow('b.png is not the same picture')
    await expect(provePack(light(new Map([...files].slice(0, 1))), files)).rejects.toThrow('b.png is missing')
    await expect(provePack(enc.encode('nonsense'), files)).rejects.toThrow('a.png is missing')
  })

  it('takes the same picture for the same, however it is packed, and no other', () => {
    const flat = pixels(png(6, 4, () => 0))
    for (const f of [0, 1, 2, 3, 4]) expect(Buffer.from(pixels(png(6, 4, () => 0, [], f))).equals(flat)).toBe(true)
    // Not the same: another shape, another kind, a colour profile, one more bit of ink.
    for (const other of [png(4, 6, () => 0), png(8, 4, () => 0, [], 0, 2), png(6, 4, () => 0, [chunk('gAMA', new Uint8Array(4))]), png(6, 4, (i) => +(i === 3))])
      expect(Buffer.from(pixels(other)).equals(flat)).toBe(false)
  })

  it('undoes each filter as the standard says', () => {
    // Two rows of two RGB pixels, worked by hand.
    const rows = (filter: number) => [...pixels(png(2, 2, (i) => [0, 10, 20, 30, 1, 2, 3, 0, 5, 5, 5, 6, 6, 6][i], [], filter, 2)).subarray(13)]
    expect(rows(0)).toEqual([10, 20, 30, 1, 2, 3, 5, 5, 5, 6, 6, 6])
    expect(rows(1)).toEqual([10, 20, 30, 11, 22, 33, 5, 5, 5, 11, 11, 11])
    expect(rows(2)).toEqual([10, 20, 30, 1, 2, 3, 15, 25, 35, 7, 8, 9])
    expect(rows(3)).toEqual([10, 20, 30, 6, 12, 18, 10, 15, 20, 14, 19, 25])
    expect(rows(4)).toEqual([10, 20, 30, 11, 22, 33, 15, 25, 35, 21, 31, 41])
    expect(() => rows(5)).toThrow('PNG filter 5')
    // Paeth, when left and corner guess equally well: left wins.
    const tie = [0, 10, 10, 10, 2, 2, 2, 0, 252, 252, 252, 0, 0, 0]
    expect([...pixels(png(2, 2, (i) => tie[i], [], 4, 2)).subarray(13)]).toEqual([10, 10, 10, 12, 12, 12, 6, 6, 6, 6, 6, 6])
  })

  it('will not vouch for a kind of PNG it cannot read', () => {
    const file = png(2, 2, () => 0)
    for (const [at, value] of [[24, 16], [25, 3], [28, 1]]) {
      const odd = Buffer.from(file)
      odd[at] = value
      expect(() => pixels(odd)).toThrow('cannot read')
    }
  })
})

describe('the art this repo ships', () => {
  it('a pack for each theme the Settings offer', () => expect(packedThemes('public')).toEqual(['swampspace', 'swampspace-hires']))

  // What it is for: a phone's first minute. The recipes stay in the files.
  it.each([
    ['swampspace-hires', 1000, 3_500_000, 600],
    ['swampspace', 850, 1_500_000, 600],
  ])('%s: every picture it names is in its pack, and is the same picture', async (theme, pictures, bytes, withRecipe) => {
    const art = themeArt('public', theme)
    expect(art.length).toBeGreaterThan(pictures)
    expect(new Set(art).size).toBe(art.length)
    // The offline copy has the pack and no PNG: anything else a theme names must be
    // of a kind the service worker keeps (src/app/swConfig.ts).
    expect(art.filter((p) => !/\.(png|webp)$/.test(p))).toEqual([])
    const files = new Map(art.filter((p) => p.endsWith('.png')).map((p) => [p, readFileSync(join('public', p))]))
    const pack = writeLightPack(new Map([...files].map(([p, f]) => [p, withoutPaperwork(f)])))
    await provePack(pack, files)
    expect(pack.length).toBeLessThan(bytes)
    expect([...files.values()].filter((f) => f.includes('workflow')).length).toBeGreaterThan(withRecipe)
  })

  let dir = ''
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  it('follows the manifests: its own first, the base theme for what it lacks', () => {
    dir = mkdtempSync(join(tmpdir(), 'light-'))
    const theme = (id: string, sprites: Record<string, unknown>): void => {
      mkdirSync(join(dir, 'themes', id), { recursive: true })
      writeFileSync(join(dir, 'themes', id, 'manifest.json'), JSON.stringify({ name: id, version: 1, sprites }))
    }
    theme('swampspace-hires', { 'unit.player': 'p.png', 'prop.barrel': null, 'fx.hit': ['h0.png', 'h1.png'] })
    theme('swampspace', { 'unit.player': 'old.png', 'prop.barrel': 'b.png', 'item.default': 'i.png', 'fx.blood': ['x.webp'] })
    const got = themeArt(dir, 'swampspace-hires')
    expect(got).toContain('themes/swampspace-hires/p.png')
    expect(got).toContain('themes/swampspace-hires/h1.png')
    expect(got).toContain('themes/swampspace/i.png')
    expect(got, 'overridden').not.toContain('themes/swampspace/old.png')
    expect(got, 'taken out on purpose').not.toContain('themes/swampspace/b.png')
    expect(got).toContain('themes/swampspace/x.webp')
    expect(themeArt(dir, 'swampspace'), 'the base theme leans on nobody').toEqual(['old.png', 'b.png', 'i.png', 'x.webp'].map((f) => `themes/swampspace/${f}`))
  })
})
