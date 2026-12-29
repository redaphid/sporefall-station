// Somebody else's eyes, for tests that ask whether a colour can still be told.

/**
 * Sight without one kind of cone: Machado, Oliveira & Fernandes (2009), severity
 * 1, on linear light. Distance: OKLab, times 100, so 2 is about the least anyone
 * can tell and 10 is plain at a glance.
 */
type Row = [number, number, number]
export const EYES: Record<string, Row[]> = {
  most: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  'no red': [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  'no green': [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  'no blue': [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
}
const by = (m: readonly Row[], v: Row): Row => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]) as Row
const light = (c: number): Row =>
  [16, 8, 0].map((s) => ((c >> s) & 0xff) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Row
export const seen = (c: number, eye: string): Row => {
  const l = by(EYES[eye], light(c)).map((v) => Math.min(1, Math.max(0, v))) as Row
  const lms = by([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], l)
  return by([[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]], lms.map(Math.cbrt) as Row)
}
export const apart = (a: number, b: number, eye: string): number => {
  const [p, q] = [seen(a, eye), seen(b, eye)]
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
}

/** The goal's arrow, calm. */
export const GOAL = 0xffd76a
/** The plainest colour of each floor, off the art. */
export const FLOORS: readonly (readonly [string, number])[] = [
  ['weeds', 0x6f7f2c],
  ['wood', 0x7c5d2f],
  ['stone', 0x7a7a72],
  ['black water', 0x2f5a4e],
]
