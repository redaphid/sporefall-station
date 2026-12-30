// The television says K7QX. Four phones come up from the sofa, look at it, and are in.
//
// A picture code (QR), made here: no library from outside, and nobody is asked to draw it.
// Only as much of the standard as a link needs: plain bytes, the lowest correction (glass
// has no scratches, and it makes the squares as large as they can be seen from a sofa),
// and the five smallest sizes, which are written in one block.

/** For each size from 21x21 up: how many bytes it holds, and how many it adds to mend. */
const SIZES = [
  { data: 19, mend: 7 },
  { data: 34, mend: 10 },
  { data: 55, mend: 15 },
  { data: 80, mend: 20 },
  { data: 108, mend: 26 },
] as const

/** Light round the edge, in squares. With less of it a camera does not find the corners. */
const QUIET = 4

/** Dark or light, row by row. */
export type Square = readonly (readonly boolean[])[]

// Sums in the field the standard mends with.
const EXP = new Uint8Array(510)
const LOG = new Uint8Array(256)
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x
  LOG[x] = i
  x = x < 128 ? x << 1 : (x << 1) ^ 0x11d
}
const times = (a: number, b: number): number => (a && b ? EXP[LOG[a] + LOG[b]] : 0)

const mendingFor = (data: readonly number[], count: number): number[] => {
  let gen = [1]
  for (let i = 0; i < count; i++) gen = [...gen, 0].map((g, k) => g ^ times(gen[k - 1] ?? 0, EXP[i]))
  const rest = [...data, ...Array<number>(count).fill(0)]
  for (let i = 0; i < data.length; i++) {
    const lead = rest[i]
    for (let k = 0; k <= count; k++) rest[i + k] ^= times(gen[k], lead)
  }
  return rest.slice(data.length)
}

/** The words as the picture carries them: what they are, how many, themselves, filling. */
const packed = (bytes: Uint8Array, room: number): number[] => {
  const bits: number[] = []
  const put = (value: number, width: number): void => {
    for (let i = width - 1; i >= 0; i--) bits.push((value >> i) & 1)
  }
  put(0b0100, 4)
  put(bytes.length, 8)
  for (const b of bytes) put(b, 8)
  put(0, 4)
  const out: number[] = []
  for (let i = 0; i < bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8).join('').padEnd(8, '0'), 2))
  for (let fill = 0xec; out.length < room; fill ^= 0xec ^ 0x11) out.push(fill)
  return out
}

/** Eight ways to turn squares over, so that no words make a picture a camera stumbles on. */
const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

/** Which correction and which mask, with ten bits to mend them: what is read first. */
const formatBits = (mask: number): number => {
  const said = (0b01 << 3) | mask
  let rest = said << 10
  for (let i = 14; i >= 10; i--) if ((rest >> i) & 1) rest ^= 0x537 << (i - 10)
  return ((said << 10) | rest) ^ 0x5412
}

/** How hard a picture is to read: long runs, blocks, false corners, too much of one kind. */
const strain = (rows: Square): number => {
  const n = rows.length
  const cols = rows.map((_, x) => rows.map((r) => r[x]))
  let sum = 0
  for (const line of [...rows, ...cols]) {
    const s = line.map((d) => (d ? '1' : '0')).join('')
    for (const [run] of s.matchAll(/1{5,}|0{5,}/g)) sum += run.length - 2
    for (let i = 0; i + 11 <= n; i++) if (/^(00001011101|10111010000)$/.test(s.slice(i, i + 11))) sum += 40
  }
  let dark = 0
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (rows[y][x]) dark++
      if (x && y && rows[y][x] === rows[y - 1][x] && rows[y][x] === rows[y][x - 1] && rows[y][x] === rows[y - 1][x - 1]) sum += 3
    }
  }
  return sum + 10 * Math.floor(Math.abs((dark * 20) / (n * n) - 10))
}

const drawn = (codewords: readonly number[], size: number, mask: number): Square => {
  const n = 21 + 4 * size
  const dark = Array.from({ length: n }, () => Array<boolean>(n).fill(false))
  const taken = Array.from({ length: n }, () => Array<boolean>(n).fill(false))
  const set = (x: number, y: number, on: boolean): void => {
    if (x < 0 || y < 0 || x >= n || y >= n) return
    dark[y][x] = on
    taken[y][x] = true
  }
  // The three corners, with a light line round each.
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy))
        set(cx + dx, cy + dy, ring !== 2 && ring !== 4)
      }
    }
  }
  // From the second size on, a small one in the fourth.
  if (size > 0) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(n - 7 + dx, n - 7 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
  for (let i = 8; i < n - 8; i++) {
    set(i, 6, i % 2 === 0)
    set(6, i, i % 2 === 0)
  }
  const format = formatBits(mask)
  for (let i = 0; i < 15; i++) {
    const on = ((format >> i) & 1) === 1
    // Said twice: round the first corner, and shared between the other two.
    if (i < 8) {
      set(8, i < 6 ? i : i + 1, on)
      set(n - 1 - i, 8, on)
    } else {
      set(i === 8 ? 7 : 14 - i, 8, on)
      set(8, n - 15 + i, on)
    }
  }
  set(8, n - 8, true)
  // The words, two columns at a time from the right, up and down again.
  let bit = 0
  for (let right = n - 1; right > 0; right -= 2) {
    if (right === 6) right--
    const up = ((n - 1 - (right > 6 ? right : right + 1)) / 2) % 2 === 0
    for (let i = 0; i < n; i++) {
      const y = up ? n - 1 - i : i
      for (const x of [right, right - 1]) {
        if (taken[y][x]) continue
        const on = (((codewords[bit >> 3] ?? 0) >> (7 - (bit & 7))) & 1) === 1
        dark[y][x] = on !== MASKS[mask](x, y)
        bit++
      }
    }
  }
  return dark
}

/** The picture of `text`, or nothing when it is too long for one. `mask`: that one, and
 * not the one that reads best. */
export const squareOf = (text: string, mask?: number): Square | undefined => {
  const bytes = new TextEncoder().encode(text)
  // Half a byte says what it is, and one more how long.
  const size = SIZES.findIndex(({ data }) => bytes.length + 2 <= data)
  if (size < 0) return undefined
  const { data, mend } = SIZES[size]
  const words = packed(bytes, data)
  const all = [...words, ...mendingFor(words, mend)]
  if (mask !== undefined) return drawn(all, size, mask)
  const ways = MASKS.map((_, i) => drawn(all, size, i))
  const strains = ways.map(strain)
  return ways[strains.indexOf(Math.min(...strains))]
}

const SVG = 'http://www.w3.org/2000/svg'

/** Drawn dark on light, with the light edge a camera needs, as large as it is let be. */
export const drawSquare = (square: Square): SVGSVGElement => {
  const svg = document.createElementNS(SVG, 'svg')
  const n = square.length + 2 * QUIET
  svg.setAttribute('viewBox', `0 0 ${n} ${n}`)
  const ground = document.createElementNS(SVG, 'rect')
  for (const [k, v] of Object.entries({ width: n, height: n, rx: 2, fill: '#f2f6ea' })) ground.setAttribute(k, `${v}`)
  const ink = document.createElementNS(SVG, 'path')
  ink.setAttribute('fill', '#0b0b12')
  ink.setAttribute('shape-rendering', 'crispEdges') // or a hair of light shows between two dark ones
  ink.setAttribute('d', square.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x + QUIET} ${y + QUIET}h1v1h-1z`] : []))).join(''))
  svg.append(ground, ink)
  return svg
}
