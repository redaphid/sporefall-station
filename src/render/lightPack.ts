// The art, without the paperwork.
//
// Every sprite carries the ComfyUI flow that made it (docs/cast-walks/RUNBOOK.md,
// "Every image carries its flow"): seven eighths of the bytes, and none of the
// picture. The files ship as they are. Beside them goes one more file, the pixels
// of the default pack in a row, so a phone on the landing pad asks once and not a
// thousand times. Whatever this file cannot answer, the originals do.
//
// This is the format alone, shared by the build that writes it
// (scripts/light-art.ts) and the page that reads it (lightArt.ts):
//
//   magic · length of the index (u32) · index, JSON [[path, bytes], …] · the files

const MAGIC = 'SPORELT1'
const HEAD = MAGIC.length + 4
/** No index is this long. A length that says so is not ours. */
const MAX_INDEX = 4_000_000

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
/** A PNG's own words about itself. Everything else in it changes the picture. */
const PAPERWORK = new Set(['tEXt', 'zTXt', 'iTXt', 'tIME'])

/** The same PNG without its text. The picture's chunks are copied byte for byte. */
export const withoutPaperwork = (png: Uint8Array): Uint8Array<ArrayBuffer> => {
  if (!SIGNATURE.every((b, i) => png[i] === b)) throw new Error('not a PNG')
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  const kept: Uint8Array[] = [png.subarray(0, 8)]
  let ended = false
  for (let at = 8; at < png.length && !ended; ) {
    const end = at + 12 + (at + 8 <= png.length ? view.getUint32(at) : Infinity)
    if (end > png.length) throw new Error('PNG cut off')
    const kind = String.fromCharCode(...png.subarray(at + 4, at + 8))
    if (!PAPERWORK.has(kind)) kept.push(png.subarray(at, end))
    ended = kind === 'IEND'
    at = end
  }
  if (!ended) throw new Error('PNG cut off')
  return joined(kept)
}

const joined = (parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export const writeLightPack = (files: ReadonlyMap<string, Uint8Array>): Uint8Array<ArrayBuffer> => {
  const index = new TextEncoder().encode(JSON.stringify([...files].map(([path, f]) => [path, f.length])))
  const head = new Uint8Array(HEAD)
  head.set(new TextEncoder().encode(MAGIC))
  new DataView(head.buffer).setUint32(MAGIC.length, index.length)
  return joined([head, index, ...files.values()])
}

export interface LightPack {
  /** The file at `path`, as soon as its bytes are in. Undefined, never a throw, once
   * it is known that they will not come: ask for the file itself. */
  get(path: string): Promise<Uint8Array<ArrayBuffer> | undefined>
  /** Settles when `get` would answer at once. */
  arrived(path: string): Promise<void>
}

type Index = Map<string, { at: number; bytes: number }>

const readIndex = (json: string): Index => {
  const raw: unknown = JSON.parse(json)
  if (!Array.isArray(raw)) throw new Error('no index')
  const index: Index = new Map()
  let at = 0
  for (const row of raw as unknown[]) {
    const [path, bytes] = Array.isArray(row) ? (row as unknown[]) : []
    if (typeof path !== 'string' || !Number.isInteger(bytes) || (bytes as number) <= 0) throw new Error('bad index')
    index.set(path, { at, bytes: bytes as number })
    at += bytes as number
  }
  return index
}

/** Reads a pack while it downloads: `chunks` gives the next bytes, undefined at the
 * end. `failed` hears, once, why it stopped short. */
export const readLightPack = (chunks: () => Promise<Uint8Array | undefined>, failed?: (why: unknown) => void): LightPack => {
  let index: Index | undefined
  let body = new Uint8Array(0)
  let have = 0 // of the body
  let over = false
  const waiting = new Map<string, (() => void)[]>()

  const isIn = (row: { at: number; bytes: number }): boolean => row.at + row.bytes <= have
  /** Nothing more will come for it: it is in, it is not ours, or it is all over. */
  const settled = (path: string): boolean => {
    const row = index?.get(path)
    return over || (!!index && (!row || isIn(row)))
  }
  const settle = (): void => {
    for (const [path, asks] of waiting) {
      if (!settled(path)) continue
      waiting.delete(path)
      for (const go of asks) go()
    }
  }
  const pump = async (): Promise<void> => {
    let head = new Uint8Array(0)
    for (let next = await chunks(); next; next = await chunks()) {
      if (!index) {
        head = joined([head, next])
        if (head.length < HEAD) continue
        if (String.fromCharCode(...head.subarray(0, MAGIC.length)) !== MAGIC) throw new Error('not a light pack')
        const size = new DataView(head.buffer).getUint32(MAGIC.length)
        if (size > MAX_INDEX) throw new Error('not a light pack')
        if (head.length < HEAD + size) continue
        index = readIndex(new TextDecoder().decode(head.subarray(HEAD, HEAD + size)))
        const last = [...index.values()].at(-1)
        body = new Uint8Array(last ? last.at + last.bytes : 0)
        next = head.subarray(HEAD + size)
      }
      const room = next.subarray(0, body.length - have)
      body.set(room, have)
      have += room.length
      settle()
    }
    if (!index || have < body.length) throw new Error('light pack cut off')
  }
  pump()
    .catch((why: unknown) => failed?.(why))
    .finally(() => {
      over = true
      settle()
    })
  const arrived = (path: string): Promise<void> =>
    new Promise((go) => {
      if (settled(path)) go()
      else waiting.set(path, [...(waiting.get(path) ?? []), go])
    })
  return {
    arrived,
    async get(path) {
      await arrived(path)
      const row = index?.get(path)
      return row && isIn(row) ? body.slice(row.at, row.at + row.bytes) : undefined
    },
  }
}
