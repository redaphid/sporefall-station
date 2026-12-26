// Build step: writes the light pack (src/render/lightPack.ts) and proves it.
//
// The build fails if one pixel of the pack differs from the file it stands for, or
// if one art file does not ship exactly as it lies in public/. See docs/deploy.md.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import type { Plugin } from 'vite'
import { readLightPack, withoutPaperwork, writeLightPack } from '../src/render/lightPack'
import { BASE_THEME_ID, DEFAULT_THEME_ID, resolveSpritePaths, validateManifest, type ThemeChain } from '../src/render/theme'

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex')

/** Every picture the default theme can ask for, in the order its manifest lists them. */
export const defaultArt = (publicDir: string): string[] => {
  const chain: ThemeChain = [DEFAULT_THEME_ID, BASE_THEME_ID].map((id) => {
    const dir = `themes/${id}/`
    const { manifest } = validateManifest(JSON.parse(readFileSync(join(publicDir, dir, 'manifest.json'), 'utf8')))
    return { id, dir, manifest }
  })
  const keys = new Set(chain.flatMap((t) => Object.keys(t.manifest.sprites)))
  return [...new Set([...keys].flatMap((k) => resolveSpritePaths(k, chain) ?? []))].filter((p) => p.endsWith('.png'))
}

/** The pixels of a PNG, row by row, with its size and colour type in front. Only the
 * kind this repo draws: 8 bits, RGB or RGBA, not interlaced. Anything else throws,
 * so it can never pass unread. */
export const pixels = (png: Uint8Array): Uint8Array => {
  const b = Buffer.from(png.buffer, png.byteOffset, png.byteLength)
  const [w, h] = [b.readUInt32BE(16), b.readUInt32BE(20)]
  const channels = { 2: 3, 6: 4 }[b[25]]
  if (b[24] !== 8 || !channels || b[28] !== 0) throw new Error(`cannot read a PNG of ${b[24]} bits, colour type ${b[25]}, interlace ${b[28]}`)
  const data: Buffer[] = []
  const other: Buffer[] = []
  for (let at = 8; at < b.length; at += 12 + b.readUInt32BE(at)) {
    const kind = b.toString('latin1', at + 4, at + 8)
    const chunk = b.subarray(at + 4, at + 8 + b.readUInt32BE(at))
    if (kind === 'IDAT') data.push(chunk.subarray(4))
    // Colour profiles, gamma, a see-through colour: they change the picture too.
    else if (!['IHDR', 'IEND', 'tEXt', 'zTXt', 'iTXt', 'tIME'].includes(kind)) other.push(chunk)
  }
  const raw = inflateSync(Buffer.concat(data))
  const line = w * channels
  if (raw.length !== h * (line + 1)) throw new Error('PNG cut off')
  const out = Buffer.alloc(h * line)
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (line + 1)]
    for (let x = 0; x < line; x++) {
      const left = x >= channels ? out[y * line + x - channels] : 0
      const up = y > 0 ? out[(y - 1) * line + x] : 0
      const corner = x >= channels && y > 0 ? out[(y - 1) * line + x - channels] : 0
      const p = left + up - corner
      const [dl, du, dc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)]
      const paeth = dl <= du && dl <= dc ? left : du <= dc ? up : corner
      const guess = [0, left, up, (left + up) >> 1, paeth][filter]
      if (guess === undefined) throw new Error(`PNG filter ${filter}`)
      out[y * line + x] = raw[y * (line + 1) + 1 + x] + guess
    }
  }
  return Buffer.concat([b.subarray(16, 29), ...other, out])
}

/** Reads `pack` as the page would and holds it against the files. Throws on the
 * first picture that is missing or not the same. */
export const provePack = async (pack: Uint8Array, files: ReadonlyMap<string, Uint8Array>): Promise<void> => {
  let sent = false
  const read = readLightPack(() => {
    const next = sent ? undefined : pack
    sent = true
    return Promise.resolve(next)
  })
  for (const [path, file] of files) {
    const light = await read.get(path)
    if (!light) throw new Error(`light pack: ${path} is missing`)
    if (sha(pixels(light)) !== sha(pixels(file))) throw new Error(`light pack: ${path} is not the same picture`)
  }
}

export const lightArt = (publicDir: string): Plugin => {
  let files = new Map<string, Uint8Array>()
  let pack: Uint8Array<ArrayBuffer> | undefined
  let name = ''
  let outDir = 'dist'
  return {
    name: 'sporefall-light-art',
    async config(_, { command }) {
      if (command === 'build') {
        files = new Map(defaultArt(publicDir).map((p) => [p, readFileSync(join(publicDir, p))]))
        pack = writeLightPack(new Map([...files].map(([p, f]) => [p, withoutPaperwork(f)])))
        await provePack(pack, files)
        name = `assets/art-${sha(pack).slice(0, 12)}.bin`
      }
      return { define: { __LIGHT_ART__: JSON.stringify(name) } }
    },
    configResolved(config) {
      outDir = config.build.outDir
    },
    generateBundle() {
      if (pack) this.emitFile({ type: 'asset', fileName: name, source: pack })
    },
    writeBundle() {
      if (!pack) return
      for (const [p, f] of files) if (sha(readFileSync(join(outDir, p))) !== sha(f)) throw new Error(`${p} does not ship as it lies in ${publicDir}`)
      const before = [...files.values()].reduce((n, f) => n + f.length, 0)
      console.log(`light art: ${files.size} pictures, ${(before / 1e6).toFixed(1)} MB of files, ${(pack.length / 1e6).toFixed(1)} MB in ${name}`)
    },
  }
}
