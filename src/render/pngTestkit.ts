// PNG pixels for tests that measure the shipped art.

import { inflateSync } from 'node:zlib'

// --- minimal PNG → RGBA decoder (8-bit, non-interlaced; what PIL emits) ------
export const decodePng = (buf: Buffer): { width: number; height: number; rgba: Uint8Array } => {
  if (buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not a PNG')
  let pos = 8
  let width = 0
  let height = 0
  let colorType = 0
  let palette: Uint8Array | null = null
  let trns: Uint8Array | null = null
  const idat: Buffer[] = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('ascii', pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      colorType = data[9]
      if (data[8] !== 8) throw new Error(`bit depth ${data[8]}: the pipeline emits 8-bit`)
      if (data[12] !== 0) throw new Error('interlaced PNG')
    } else if (type === 'PLTE') palette = new Uint8Array(data)
    else if (type === 'tRNS') trns = new Uint8Array(data)
    else if (type === 'IDAT') idat.push(Buffer.from(data))
    else if (type === 'IEND') break
    pos += 12 + len
  }
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType]
  if (!channels) throw new Error(`unsupported color type ${colorType}`)
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const rgba = new Uint8Array(width * height * 4)
  const prev = new Uint8Array(stride)
  const line = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? line[i - channels] : 0
      const b = prev[i]
      const c = i >= channels ? prev[i - channels] : 0
      let v = src[i]
      if (filter === 1) v = (v + a) & 0xff
      else if (filter === 2) v = (v + b) & 0xff
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 0xff
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff
      }
      line[i] = v
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4
      if (colorType === 6) rgba.set(line.subarray(x * 4, x * 4 + 4), o)
      else if (colorType === 2) {
        rgba.set(line.subarray(x * 3, x * 3 + 3), o)
        rgba[o + 3] = 255
      } else if (colorType === 3 && palette) {
        const idx = line[x]
        rgba.set(palette.subarray(idx * 3, idx * 3 + 3), o)
        rgba[o + 3] = trns && idx < trns.length ? trns[idx] : 255
      } else if (colorType === 0) {
        rgba[o] = rgba[o + 1] = rgba[o + 2] = line[x]
        rgba[o + 3] = 255
      } else {
        // 4 = gray+alpha
        rgba[o] = rgba[o + 1] = rgba[o + 2] = line[x * 2]
        rgba[o + 3] = line[x * 2 + 1]
      }
    }
    prev.set(line)
  }
  return { width, height, rgba }
}
