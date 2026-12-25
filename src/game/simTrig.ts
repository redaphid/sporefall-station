// Sine, cosine and arctangent for the SIMULATION: the same bits on every engine.
//
// WHY. `Math.sin`, `Math.cos` and `Math.atan2` are implementation-defined, like
// the `Math.hypot` that simMath.ts replaced, and engines use the freedom. Asked
// the same questions, Chromium and Node part ways on one arctangent in six, by
// the last digit. The sim turns facings into positions and positions into
// facings on every tick, so two phones left the same world within seven ticks.
//
// These are the fdlibm routines, written with nothing but `+ - * /`, which
// IEEE 754 requires to be correctly rounded, and a look at a number's exponent.
// Node's own three are the same routines, so the results here are Node's to the
// bit (simTrig.test.ts), and no recording made there moved.
//
// So the order of the operations IS the answer: `a - b - c` and `a - (b + c)`
// are two different numbers here. Do not tidy the arithmetic.
//
// fdlibm's notice asks to be kept:
//
//   Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
//   Developed at SunSoft, a Sun Microsystems, Inc. business.
//   Permission to use, copy, modify, and distribute this software is freely
//   granted, provided that this notice is preserved.

const bits = new DataView(new ArrayBuffer(8))

/** The top 32 bits of |x|: the exponent, then the first 20 bits of the fraction.
 * They order positive numbers as the numbers themselves are ordered. */
const topOf = (x: number): number => {
  bits.setFloat64(0, x)
  return bits.getUint32(0) & 0x7fffffff
}

/** x with the lower half of its bits cleared. */
const coarse = (x: number): number => {
  bits.setFloat64(0, x)
  bits.setUint32(4, 0)
  return bits.getFloat64(0)
}

/** 2 to the power -27. Below it the first term of a series is the whole answer. */
const TINY = 7.450580596923828e-9

const sinSeries = (z: number): number =>
  0.00833333333332249 +
  z * (-0.0001984126982985795 + z * (0.0000027557313707070068 + z * (-2.5050760253406863e-8 + z * 1.58969099521155e-10)))
const SIN_1 = -0.16666666666666632

/** Sine of an angle within half a right angle of zero, taken as it came. */
const sinOf = (x: number): number => {
  if (Math.abs(x) < TINY) return x
  const z = x * x
  return x + z * x * (SIN_1 + z * sinSeries(z))
}

/** Sine of `x + tail`: what is left of an angle that had right angles taken off
 * it. `tail` is the part of the rest that `x` could not hold. */
const sinOfRest = (x: number, tail: number): number => {
  if (Math.abs(x) < TINY) return x
  const z = x * x
  const v = z * x
  return x - (z * (0.5 * tail - v * sinSeries(z)) - tail - v * SIN_1)
}

/** Cosine of `x + tail`, over the same range. */
const cosOfRest = (x: number, tail: number): number => {
  if (Math.abs(x) < TINY) return 1
  const z = x * x
  const r =
    z *
    (0.0416666666666666 +
      z *
        (-0.001388888888887411 +
          z * (0.00002480158728947673 + z * (-2.7557314351390663e-7 + z * (2.087572321298175e-9 + z * -1.1359647557788195e-11)))))
  const top = topOf(x)
  if (top < 0x3fd33333) return 1 - (0.5 * z - (z * r - x * tail))
  // Past 0.3, 1 - z/2 would lose digits. Take a round amount off each first.
  const q = top > 0x3fe90000 ? 0.28125 : coarse(Math.abs(x) / 4)
  return 1 - q - (0.5 * z - q - (z * r - x * tail))
}

/** Past this, a count of right angles no longer multiplies out exactly. The
 * sim's angles stay within a few turns; one typed into a save may not. */
const FAR = 1048576 * (Math.PI / 2)

/** What `reduce` leaves of an angle: the rest, and its tail. One array for all,
 * so that no call allocates. */
const left = new Float64Array(2)

/** Take whole right angles off `x`, leaving `left` within half of one of zero.
 * Returns how many went. */
const reduce = (x: number): number => {
  const top = topOf(x)
  if (top <= 0x3fe921fb) {
    left[0] = x
    left[1] = 0
    return 0
  }
  const size = Math.abs(x)
  const n = top < 0x4002d97c ? 1 : Math.floor(size * 0.6366197723675814 + 0.5)
  // A right angle comes in three helpings, short enough to multiply by `n`
  // exactly, each with what it leaves over. Close to a whole number of right
  // angles most digits cancel, and the next helping puts them back.
  let r = size - n * 1.5707963267341256
  let w = n * 6.077100506506192e-11
  let rest = r - w
  if ((top >> 20) - (topOf(rest) >> 20) > 16) {
    const before = r
    w = n * 6.077100506303966e-11
    r = before - w
    w = n * 2.0222662487959506e-21 - (before - r - w)
    rest = r - w
    if ((top >> 20) - (topOf(rest) >> 20) > 49) {
      const still = r
      w = n * 2.0222662487111665e-21
      r = still - w
      w = n * 8.4784276603689e-32 - (still - r - w)
      rest = r - w
    }
  }
  const tail = r - rest - w
  left[0] = x < 0 ? -rest : rest
  left[1] = x < 0 ? -tail : tail
  return x < 0 ? -n : n
}

/** An angle `reduce` can take. The remainder is exact on every engine; that 2π
 * is not quite 2π only shows this far out. */
const near = (x: number): number => (Math.abs(x) > FAR ? x % (2 * Math.PI) : x)

/** `Math.sin`, with one answer. */
export const sin = (x: number): number => {
  if (!Number.isFinite(x)) return NaN
  const n = reduce(near(x))
  if (n === 0) return sinOf(left[0])
  const s = n & 1 ? cosOfRest(left[0], left[1]) : sinOfRest(left[0], left[1])
  return n & 2 ? -s : s
}

/** `Math.cos`, with one answer. */
export const cos = (x: number): number => {
  if (!Number.isFinite(x)) return NaN
  const n = reduce(near(x))
  const c = n & 1 ? sinOfRest(left[0], left[1]) : cosOfRest(left[0], left[1])
  return (n + 1) & 2 ? -c : c
}

/** Arctangent of `a`, 0 or more: around the nearest of five angles whose own
 * tangents are known. */
const atanOf = (a: number): number => {
  let x = a
  let base = 0
  let baseTail = 0
  if (a >= 2.4375) {
    base = 1.5707963267948966
    baseTail = 6.123233995736766e-17
    x = -1 / a
  } else if (a >= 1.1875) {
    base = 0.982793723247329
    baseTail = 1.3903311031230998e-17
    x = (a - 1.5) / (1 + 1.5 * a)
  } else if (a >= 0.6875) {
    base = 0.7853981633974483
    baseTail = 3.061616997868383e-17
    x = (a - 1) / (a + 1)
  } else if (a >= 0.4375) {
    base = 0.4636476090008061
    baseTail = 2.2698777452961687e-17
    x = (2 * a - 1) / (2 + a)
  } else if (a < TINY) return a
  const z = x * x
  const w = z * z
  const odd =
    z *
    (0.3333333333333293 +
      w *
        (0.14285714272503466 +
          w * (0.09090887133436507 + w * (0.06661073137387531 + w * (0.049768779946159324 + w * 0.016285820115365782)))))
  const even =
    w *
    (-0.19999999999876483 +
      w * (-0.11111110405462356 + w * (-0.0769187620504483 + w * (-0.058335701337905735 + w * -0.036531572744216916))))
  return base === 0 ? x - x * (odd + even) : base - (x * (odd + even) - baseTail - x)
}

/** `Math.atan2`, with one answer. */
export const atan2 = (y: number, x: number): number => {
  if (Number.isNaN(y) || Number.isNaN(x)) return NaN
  const down = y < 0 || Object.is(y, -0)
  const up = Math.abs(y)
  const along = Math.abs(x)
  // Zero over zero and infinity over infinity have no ratio, and an answer.
  const ratio = up === 0 ? 0 : up === along ? 1 : up / along
  if (ratio === Infinity || (topOf(up) - topOf(along)) >> 20 > 60) return down ? -Math.PI / 2 : Math.PI / 2
  let z = atanOf(ratio)
  if (x < 0 || (up === 0 && Object.is(x, -0))) z = Math.PI - (z - 1.2246467991473532e-16)
  return down ? -z : z
}
