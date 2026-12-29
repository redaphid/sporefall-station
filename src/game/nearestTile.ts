import { isSolidTile, type Level } from './levelgen/level'

/** The nearest tile to `from` that will do, in steps, by way of any that are not
 * walls nor `shut`: in the same room, that is, with its doors shut. Not `from`
 * itself. The one in front comes first, then right, left, behind. */
export const nearestTile = (level: Level, from: number, good: (k: number) => boolean, shut: (k: number) => boolean): number | undefined => {
  const W = level.w
  const seen = new Set([from])
  for (const k of seen) {
    for (const n of [k + W, k + 1, k - 1, k - W]) {
      if (seen.has(n) || shut(n) || isSolidTile(level, n % W, Math.floor(n / W))) continue
      if (good(n)) return n
      seen.add(n)
    }
  }
  return undefined
}
